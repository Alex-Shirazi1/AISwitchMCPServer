import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildHandoffMarkdown, buildResumePrompt } from "./handoff.js";
import {
  deleteSession,
  generateId,
  getLatestSession,
  getSession,
  getStoreLocation,
  listSessions,
  saveSession,
  updateSession,
} from "./storage.js";
import { Session } from "./types.js";

const SESSION_STATUS = z.enum(["in_progress", "paused", "completed"]);

type SessionStatus = Session["status"];

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeTextList(values: string[]): string[] {
  const cleaned = values
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return [...new Set(cleaned)];
}

function appendUnique(base: string[], additions: string[]): string[] {
  return [...new Set([...base, ...normalizeTextList(additions)])];
}

function sessionSummaryLine(session: Session): string {
  return `${session.id} | ${session.status} | ${session.task} | updated ${session.last_updated}`;
}

function buildSessionPayload(
  session: Session,
  includeHandoff: boolean,
  targetAssistant?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { session };

  if (includeHandoff) {
    payload.handoff_markdown = buildHandoffMarkdown(session);
    payload.resume_prompt = buildResumePrompt(session, targetAssistant);
  }

  return payload;
}

function textResult(
  text: string,
  structuredContent?: Record<string, unknown>,
): {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
} {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function errorResult(text: string): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  return {
    content: [{ type: "text", text }],
    isError: true,
  };
}

export function createAiSwitchServer(): McpServer {
  const server = new McpServer({
    name: "ai-switch-mcp-server",
    version: "1.0.0",
  });

  server.registerTool(
    "start_session",
    {
      description:
        "Create a new cross-assistant coding session for resumable handoff context.",
      inputSchema: {
        project_path: z.string().min(1).describe("Absolute or project path."),
        task: z.string().min(1).describe("Current task objective."),
        source_assistant: z
          .string()
          .min(1)
          .default("unknown")
          .describe("Assistant currently handling the task."),
        status: SESSION_STATUS.default("in_progress"),
        current_step: z.string().default(""),
        next_steps: z.array(z.string()).default([]),
        notes: z.string().default(""),
        error_context: z.string().default(""),
        files_modified: z.array(z.string()).default([]),
        files_created: z.array(z.string()).default([]),
        initial_progress_summary: z.string().optional(),
      },
    },
    async (args) => {
      const timestamp = nowIso();
      const session: Session = {
        id: generateId(),
        project_path: args.project_path.trim(),
        task: args.task.trim(),
        started_at: timestamp,
        last_updated: timestamp,
        source_assistant: args.source_assistant.trim(),
        status: args.status as SessionStatus,
        progress: args.initial_progress_summary
          ? [
              {
                timestamp,
                assistant: args.source_assistant.trim(),
                summary: args.initial_progress_summary.trim(),
              },
            ]
          : [],
        files_modified: normalizeTextList(args.files_modified),
        files_created: normalizeTextList(args.files_created),
        current_step: args.current_step.trim(),
        next_steps: normalizeTextList(args.next_steps),
        notes: args.notes.trim(),
        error_context: args.error_context.trim(),
      };

      saveSession(session);

      return textResult(
        `Started session ${session.id} for task "${session.task}".`,
        buildSessionPayload(session, true),
      );
    },
  );

  server.registerTool(
    "append_progress",
    {
      description:
        "Append a progress update from the active assistant to an existing session.",
      inputSchema: {
        session_id: z.string().min(1),
        assistant: z.string().min(1),
        summary: z.string().min(1),
        current_step: z.string().optional(),
        next_steps: z.array(z.string()).optional(),
        files_modified: z.array(z.string()).default([]),
        files_created: z.array(z.string()).default([]),
      },
    },
    async (args) => {
      const timestamp = nowIso();
      const updated = updateSession(args.session_id, (session) => {
        const next: Session = {
          ...session,
          last_updated: timestamp,
          progress: [
            ...session.progress,
            {
              timestamp,
              assistant: args.assistant.trim(),
              summary: args.summary.trim(),
            },
          ],
          files_modified: appendUnique(session.files_modified, args.files_modified),
          files_created: appendUnique(session.files_created, args.files_created),
        };

        if (typeof args.current_step === "string") {
          next.current_step = args.current_step.trim();
        }
        if (Array.isArray(args.next_steps)) {
          next.next_steps = normalizeTextList(args.next_steps);
        }

        return next;
      });

      if (!updated) {
        return errorResult(`Session ${args.session_id} not found.`);
      }

      return textResult(
        `Added progress entry to session ${updated.id}.`,
        buildSessionPayload(updated, false),
      );
    },
  );

  server.registerTool(
    "update_session",
    {
      description:
        "Patch session metadata, task state, notes, status, and optional progress details.",
      inputSchema: {
        session_id: z.string().min(1),
        assistant: z.string().default("unknown"),
        task: z.string().optional(),
        source_assistant: z.string().optional(),
        status: SESSION_STATUS.optional(),
        current_step: z.string().optional(),
        next_steps: z.array(z.string()).optional(),
        progress_summary: z.string().optional(),
        notes_replace: z.string().optional(),
        notes_append: z.string().optional(),
        error_context: z.string().optional(),
        append_files_modified: z.array(z.string()).default([]),
        append_files_created: z.array(z.string()).default([]),
      },
    },
    async (args) => {
      const timestamp = nowIso();
      const updated = updateSession(args.session_id, (session) => {
        const next: Session = {
          ...session,
          last_updated: timestamp,
          files_modified: appendUnique(
            session.files_modified,
            args.append_files_modified,
          ),
          files_created: appendUnique(
            session.files_created,
            args.append_files_created,
          ),
        };

        if (typeof args.task === "string") {
          next.task = args.task.trim();
        }
        if (typeof args.source_assistant === "string") {
          next.source_assistant = args.source_assistant.trim();
        }
        if (args.status) {
          next.status = args.status as SessionStatus;
        }
        if (typeof args.current_step === "string") {
          next.current_step = args.current_step.trim();
        }
        if (Array.isArray(args.next_steps)) {
          next.next_steps = normalizeTextList(args.next_steps);
        }
        if (typeof args.error_context === "string") {
          next.error_context = args.error_context.trim();
        }
        if (typeof args.notes_replace === "string") {
          next.notes = args.notes_replace.trim();
        }
        if (typeof args.notes_append === "string" && args.notes_append.trim()) {
          const appended = `[${timestamp}] (${args.assistant.trim()}) ${args.notes_append.trim()}`;
          next.notes = next.notes ? `${next.notes}\n${appended}` : appended;
        }
        if (typeof args.progress_summary === "string" && args.progress_summary.trim()) {
          next.progress = [
            ...next.progress,
            {
              timestamp,
              assistant: args.assistant.trim(),
              summary: args.progress_summary.trim(),
            },
          ];
        }

        return next;
      });

      if (!updated) {
        return errorResult(`Session ${args.session_id} not found.`);
      }

      return textResult(
        `Updated session ${updated.id}.`,
        buildSessionPayload(updated, false),
      );
    },
  );

  server.registerTool(
    "get_session",
    {
      description:
        "Fetch one session by ID with optional markdown handoff and resume prompt.",
      inputSchema: {
        session_id: z.string().min(1),
        include_handoff: z.boolean().default(true),
        target_assistant: z.string().optional(),
      },
    },
    async (args) => {
      const session = getSession(args.session_id);
      if (!session) {
        return errorResult(`Session ${args.session_id} not found.`);
      }

      return textResult(
        `Loaded session ${sessionSummaryLine(session)}.`,
        buildSessionPayload(session, args.include_handoff, args.target_assistant),
      );
    },
  );

  server.registerTool(
    "get_latest_session",
    {
      description:
        "Get the most recently updated session, optionally scoped by project path.",
      inputSchema: {
        project_path: z.string().optional(),
        include_completed: z.boolean().default(false),
        include_handoff: z.boolean().default(true),
        target_assistant: z.string().optional(),
      },
    },
    async (args) => {
      const session = getLatestSession(
        args.project_path?.trim(),
        args.include_completed,
      );
      if (!session) {
        return errorResult("No matching session found.");
      }

      return textResult(
        `Loaded latest session ${sessionSummaryLine(session)}.`,
        buildSessionPayload(session, args.include_handoff, args.target_assistant),
      );
    },
  );

  server.registerTool(
    "list_sessions",
    {
      description:
        "List recent sessions with filters for project path and status.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).default(20),
        project_path: z.string().optional(),
        status: z
          .enum(["in_progress", "paused", "completed", "all"])
          .default("all"),
      },
    },
    async (args) => {
      const sessions = listSessions({
        limit: args.limit,
        projectPath: args.project_path?.trim(),
        status: args.status as SessionStatus | "all",
      });

      const lines = sessions.map((session) => `- ${sessionSummaryLine(session)}`);
      const message =
        sessions.length > 0
          ? `Found ${sessions.length} session(s):\n${lines.join("\n")}`
          : "No sessions found.";

      return textResult(message, {
        count: sessions.length,
        sessions,
      });
    },
  );

  server.registerTool(
    "complete_session",
    {
      description:
        "Mark a session completed and optionally append final summary/notes.",
      inputSchema: {
        session_id: z.string().min(1),
        assistant: z.string().default("unknown"),
        completion_summary: z.string().optional(),
        final_notes: z.string().optional(),
      },
    },
    async (args) => {
      const timestamp = nowIso();
      const updated = updateSession(args.session_id, (session) => {
        const next: Session = {
          ...session,
          status: "completed",
          last_updated: timestamp,
        };

        if (typeof args.final_notes === "string" && args.final_notes.trim()) {
          next.notes = args.final_notes.trim();
        }

        if (
          typeof args.completion_summary === "string" &&
          args.completion_summary.trim()
        ) {
          next.progress = [
            ...next.progress,
            {
              timestamp,
              assistant: args.assistant.trim(),
              summary: args.completion_summary.trim(),
            },
          ];
        }

        return next;
      });

      if (!updated) {
        return errorResult(`Session ${args.session_id} not found.`);
      }

      return textResult(
        `Marked session ${updated.id} as completed.`,
        buildSessionPayload(updated, false),
      );
    },
  );

  server.registerTool(
    "delete_session",
    {
      description:
        "Delete a saved session by ID. Requires confirm=true to prevent accidental deletion.",
      inputSchema: {
        session_id: z.string().min(1),
        confirm: z.boolean().default(false),
      },
    },
    async (args) => {
      if (!args.confirm) {
        return errorResult(
          "Deletion blocked. Re-run with confirm=true to delete the session.",
        );
      }

      const deleted = deleteSession(args.session_id);
      if (!deleted) {
        return errorResult(`Session ${args.session_id} not found.`);
      }

      return textResult(`Deleted session ${args.session_id}.`);
    },
  );

  server.registerTool(
    "generate_handoff",
    {
      description:
        "Generate a portable markdown handoff and resume prompt from a session.",
      inputSchema: {
        session_id: z.string().optional(),
        project_path: z.string().optional(),
        include_completed: z.boolean().default(true),
        target_assistant: z.string().optional(),
      },
    },
    async (args) => {
      const session =
        typeof args.session_id === "string" && args.session_id.trim()
          ? getSession(args.session_id.trim())
          : getLatestSession(args.project_path?.trim(), args.include_completed);

      if (!session) {
        return errorResult(
          "No matching session found for handoff generation.",
        );
      }

      const handoffMarkdown = buildHandoffMarkdown(session);
      const resumePrompt = buildResumePrompt(session, args.target_assistant);

      return textResult(
        `Generated handoff for session ${session.id}.`,
        {
          session,
          handoff_markdown: handoffMarkdown,
          resume_prompt: resumePrompt,
        },
      );
    },
  );

  server.registerTool(
    "store_info",
    {
      description:
        "Show the active storage file path so different MCP clients share the same history.",
      inputSchema: {},
    },
    async () => {
      const location = getStoreLocation();
      return textResult(
        `Session store file: ${location.file}`,
        {
          store_dir: location.dir,
          store_file: location.file,
        },
      );
    },
  );

  return server;
}
