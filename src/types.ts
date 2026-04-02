/**
 * AI Switch MCP Server - Type Definitions
 * 
 * Core data model for cross-assistant session continuity.
 */

export interface ProgressEntry {
  timestamp: string;
  assistant: string;
  summary: string;
}

export interface Session {
  id: string;
  project_path: string;
  task: string;
  started_at: string;
  last_updated: string;
  source_assistant: string;
  status: "in_progress" | "paused" | "completed";
  progress: ProgressEntry[];
  files_modified: string[];
  files_created: string[];
  current_step: string;
  next_steps: string[];
  notes: string;
  error_context: string;
}

export interface SessionStore {
  version: number;
  sessions: Session[];
}
