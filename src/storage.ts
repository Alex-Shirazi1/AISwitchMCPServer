/**
 * AI Switch MCP Server - Storage Layer
 *
 * JSON file persistence for cross-assistant handoff sessions.
 *
 * Defaults:
 * - Directory: ~/.aiswitch
 * - File: ~/.aiswitch/sessions.json
 *
 * Environment overrides:
 * - AISWITCH_STORE_DIR
 * - AISWITCH_STORE_FILE
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Session, SessionStore } from "./types.js";

export interface ListSessionsOptions {
  limit?: number;
  projectPath?: string;
  status?: Session["status"] | "all";
}

function defaultStoreDir(): string {
  return path.join(os.homedir(), ".aiswitch");
}

function getStoreDir(): string {
  const customDir = process.env.AISWITCH_STORE_DIR?.trim();
  return customDir && customDir.length > 0 ? customDir : defaultStoreDir();
}

function getStoreFile(): string {
  const customFile = process.env.AISWITCH_STORE_FILE?.trim();
  if (customFile && customFile.length > 0) {
    return customFile;
  }
  return path.join(getStoreDir(), "sessions.json");
}

export function getStoreLocation(): { dir: string; file: string } {
  const file = getStoreFile();
  return { dir: path.dirname(file), file };
}

function ensureStoreDir(): void {
  const { dir } = getStoreLocation();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isSessionStore(value: unknown): value is SessionStore {
  if (!value || typeof value !== "object") {
    return false;
  }
  const maybe = value as Partial<SessionStore>;
  return typeof maybe.version === "number" && Array.isArray(maybe.sessions);
}

function readStore(): SessionStore {
  const { file } = getStoreLocation();
  ensureStoreDir();

  if (!fs.existsSync(file)) {
    return { version: 1, sessions: [] };
  }

  try {
    const data = fs.readFileSync(file, "utf-8");
    const parsed = JSON.parse(data) as unknown;
    if (!isSessionStore(parsed)) {
      return { version: 1, sessions: [] };
    }
    return parsed;
  } catch {
    return { version: 1, sessions: [] };
  }
}

function writeStore(store: SessionStore): void {
  const { file } = getStoreLocation();
  ensureStoreDir();

  const tmpFile = `${file}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), "utf-8");
  fs.renameSync(tmpFile, file);
}

function sortByLastUpdatedDesc(sessions: Session[]): Session[] {
  return sessions.sort(
    (a, b) => new Date(b.last_updated).getTime() - new Date(a.last_updated).getTime(),
  );
}

export function generateId(): string {
  return `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function saveSession(session: Session): void {
  const store = readStore();
  const idx = store.sessions.findIndex((s) => s.id === session.id);

  if (idx >= 0) {
    store.sessions[idx] = session;
  } else {
    store.sessions.push(session);
  }

  writeStore(store);
}

export function updateSession(
  id: string,
  updater: (session: Session) => Session,
): Session | undefined {
  const store = readStore();
  const idx = store.sessions.findIndex((s) => s.id === id);

  if (idx < 0) {
    return undefined;
  }

  const nextSession = updater(store.sessions[idx]);
  store.sessions[idx] = nextSession;
  writeStore(store);
  return nextSession;
}

export function getSession(id: string): Session | undefined {
  const store = readStore();
  return store.sessions.find((s) => s.id === id);
}

export function getLatestSession(
  projectPath?: string,
  includeCompleted: boolean = false,
): Session | undefined {
  const sessions = listSessions({
    limit: Number.MAX_SAFE_INTEGER,
    projectPath,
    status: includeCompleted ? "all" : undefined,
  });

  return sessions[0];
}

export function listSessions(options: ListSessionsOptions = {}): Session[] {
  const { limit = 20, projectPath, status = "all" } = options;
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 20;

  const store = readStore();
  let sessions = [...store.sessions];

  if (projectPath) {
    sessions = sessions.filter((session) => session.project_path === projectPath);
  }

  if (status !== "all") {
    sessions = sessions.filter((session) => session.status === status);
  }

  return sortByLastUpdatedDesc(sessions).slice(0, safeLimit);
}

export function deleteSession(id: string): boolean {
  const store = readStore();
  const idx = store.sessions.findIndex((s) => s.id === id);

  if (idx < 0) {
    return false;
  }

  store.sessions.splice(idx, 1);
  writeStore(store);
  return true;
}
