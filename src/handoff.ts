import { Session } from "./types.js";

function bulletList(items: string[]): string {
  if (items.length === 0) {
    return "- (none)";
  }
  return items.map((item) => `- ${item}`).join("\n");
}

export function buildHandoffMarkdown(session: Session): string {
  const recentProgress = session.progress
    .slice(-10)
    .map(
      (entry) =>
        `- [${entry.timestamp}] (${entry.assistant}) ${entry.summary}`,
    )
    .join("\n");

  return [
    "# AI Switch Handoff",
    "",
    `- Session ID: ${session.id}`,
    `- Status: ${session.status}`,
    `- Project Path: ${session.project_path}`,
    `- Source Assistant: ${session.source_assistant}`,
    `- Started At: ${session.started_at}`,
    `- Last Updated: ${session.last_updated}`,
    "",
    "## Task",
    session.task || "(not set)",
    "",
    "## Current Step",
    session.current_step || "(not set)",
    "",
    "## Next Steps",
    bulletList(session.next_steps),
    "",
    "## Files Modified",
    bulletList(session.files_modified),
    "",
    "## Files Created",
    bulletList(session.files_created),
    "",
    "## Error Context",
    session.error_context || "(none)",
    "",
    "## Notes",
    session.notes || "(none)",
    "",
    "## Recent Progress",
    recentProgress || "- (none)",
  ].join("\n");
}

export function buildResumePrompt(
  session: Session,
  targetAssistant?: string,
): string {
  const targetPrefix = targetAssistant?.trim()
    ? `You are ${targetAssistant},`
    : "You are the next assistant,";

  return [
    `${targetPrefix} continuing an in-progress coding task from another assistant.`,
    "Do not restart from scratch; continue from the saved context below.",
    "",
    "Requirements:",
    "1) Continue from the current step and prioritize the next steps listed.",
    "2) Respect listed files modified/created before making new changes.",
    "3) If context is incomplete, ask a minimal clarifying question and proceed.",
    "",
    "--- BEGIN HANDOFF CONTEXT ---",
    buildHandoffMarkdown(session),
    "--- END HANDOFF CONTEXT ---",
  ].join("\n");
}
