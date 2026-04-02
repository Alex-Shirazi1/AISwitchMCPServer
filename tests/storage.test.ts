import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import {
  deleteSession,
  getLatestSession,
  getSession,
  listSessions,
  saveSession,
  updateSession,
} from "../src/storage.js";
import { Session } from "../src/types.js";

const tempDirs: string[] = [];

function withTempStore(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiswitch-storage-test-"));
  tempDirs.push(dir);
  process.env.AISWITCH_STORE_DIR = dir;
  delete process.env.AISWITCH_STORE_FILE;
}

function buildSession(partial: Partial<Session>): Session {
  return {
    id: partial.id ?? "session_test",
    project_path: partial.project_path ?? "/tmp/project",
    task: partial.task ?? "Test task",
    started_at: partial.started_at ?? "2026-01-01T00:00:00.000Z",
    last_updated: partial.last_updated ?? "2026-01-01T00:00:00.000Z",
    source_assistant: partial.source_assistant ?? "cursor",
    status: partial.status ?? "in_progress",
    progress: partial.progress ?? [],
    files_modified: partial.files_modified ?? [],
    files_created: partial.files_created ?? [],
    current_step: partial.current_step ?? "",
    next_steps: partial.next_steps ?? [],
    notes: partial.notes ?? "",
    error_context: partial.error_context ?? "",
  };
}

afterEach(() => {
  delete process.env.AISWITCH_STORE_DIR;
  delete process.env.AISWITCH_STORE_FILE;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("saveSession + getSession + listSessions roundtrip", () => {
  withTempStore();
  const session = buildSession({
    id: "session_1",
    task: "Roundtrip",
    last_updated: "2026-02-01T00:00:00.000Z",
  });

  saveSession(session);
  const fromGet = getSession("session_1");
  const fromList = listSessions({ limit: 10 });

  assert.ok(fromGet);
  assert.equal(fromGet.task, "Roundtrip");
  assert.equal(fromList.length, 1);
  assert.equal(fromList[0].id, "session_1");
});

test("getLatestSession skips completed by default", () => {
  withTempStore();
  saveSession(
    buildSession({
      id: "session_completed",
      status: "completed",
      last_updated: "2026-03-01T00:00:00.000Z",
    }),
  );
  saveSession(
    buildSession({
      id: "session_active",
      status: "in_progress",
      last_updated: "2026-03-02T00:00:00.000Z",
    }),
  );

  const latestDefault = getLatestSession();
  const latestIncludingCompleted = getLatestSession(undefined, true);

  assert.ok(latestDefault);
  assert.equal(latestDefault.id, "session_active");
  assert.ok(latestIncludingCompleted);
  assert.equal(latestIncludingCompleted.id, "session_active");
});

test("updateSession applies changes and persists", () => {
  withTempStore();
  saveSession(
    buildSession({
      id: "session_patch",
      task: "Old Task",
      last_updated: "2026-04-01T10:00:00.000Z",
    }),
  );

  const updated = updateSession("session_patch", (session) => ({
    ...session,
    task: "New Task",
    last_updated: "2026-04-01T11:00:00.000Z",
  }));

  const fetched = getSession("session_patch");
  assert.ok(updated);
  assert.equal(updated.task, "New Task");
  assert.ok(fetched);
  assert.equal(fetched.task, "New Task");
});

test("deleteSession removes existing session", () => {
  withTempStore();
  saveSession(buildSession({ id: "session_delete_me" }));

  const before = getSession("session_delete_me");
  const deleted = deleteSession("session_delete_me");
  const after = getSession("session_delete_me");

  assert.ok(before);
  assert.equal(deleted, true);
  assert.equal(after, undefined);
});
