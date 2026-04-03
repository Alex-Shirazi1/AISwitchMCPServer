import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const tempDirs: string[] = [];

function buildSpawnEnv(overrides: Record<string, string>): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") {
      base[key] = value;
    }
  }
  return { ...base, ...overrides };
}

function getStructuredContent(
  toolResult: Awaited<ReturnType<Client["callTool"]>>,
): Record<string, unknown> {
  if (
    "structuredContent" in toolResult &&
    toolResult.structuredContent &&
    typeof toolResult.structuredContent === "object"
  ) {
    return toolResult.structuredContent as Record<string, unknown>;
  }

  throw new Error("Tool result did not include structuredContent.");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("MCP server supports end-to-end session continuity flow", async () => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "aiswitch-mcp-int-test-"));
  tempDirs.push(storeDir);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(process.cwd(), "dist/src/index.js")],
    cwd: process.cwd(),
    env: buildSpawnEnv({
      AISWITCH_STORE_DIR: storeDir,
    }),
    stderr: "pipe",
  });

  const client = new Client(
    { name: "ai-switch-mcp-test-client", version: "1.0.0" },
    { capabilities: {} },
  );

  await client.connect(transport);

  try {
    const tools = await client.listTools();
    const toolNames = tools.tools.map((tool) => tool.name);
    assert.ok(toolNames.includes("start_session"));
    assert.ok(toolNames.includes("append_progress"));
    assert.ok(toolNames.includes("generate_handoff"));
    assert.ok(toolNames.includes("continue_task"));

    const start = await client.callTool({
      name: "start_session",
      arguments: {
        project_path: "/tmp/demo-project",
        task: "Implement MCP continuity bridge",
        source_assistant: "Cursor",
        current_step: "Scaffold server files",
        next_steps: ["Add tests", "Write docs"],
      },
    });

    const startPayload = getStructuredContent(start);
    const session = startPayload.session as { id: string; task: string };
    assert.ok(session.id.startsWith("session_"));
    assert.equal(session.task, "Implement MCP continuity bridge");

    await client.callTool({
      name: "append_progress",
      arguments: {
        session_id: session.id,
        assistant: "Cursor",
        summary: "Implemented tool handlers and storage.",
        files_modified: ["src/server.ts", "src/storage.ts"],
      },
    });

    const continued = await client.callTool({
      name: "continue_task",
      arguments: {
        user_request: "continue MCP continuity bridge feature",
        target_assistant: "Cursor",
      },
    });

    const continuedPayload = getStructuredContent(continued);
    const continuedSession = continuedPayload.session as { id: string };
    const quickContinueInstruction = continuedPayload.quick_continue_instruction as string;
    assert.equal(continuedSession.id, session.id);
    assert.match(quickContinueInstruction, /continue/i);

    const latest = await client.callTool({
      name: "get_latest_session",
      arguments: {
        project_path: "/tmp/demo-project",
        include_handoff: true,
        target_assistant: "Claude Code",
      },
    });

    const latestPayload = getStructuredContent(latest);
    const resumePrompt = latestPayload.resume_prompt as string;
    assert.match(resumePrompt, /Claude Code/);
    assert.match(resumePrompt, /BEGIN HANDOFF CONTEXT/);

    const completed = await client.callTool({
      name: "complete_session",
      arguments: {
        session_id: session.id,
        assistant: "Claude Code",
        completion_summary: "Feature finished and verified.",
      },
    });

    const completedPayload = getStructuredContent(completed);
    const completedSession = completedPayload.session as { status: string };
    assert.equal(completedSession.status, "completed");
  } finally {
    await transport.close();
  }
});
