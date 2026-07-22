import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { applyEvent, snapshot, getSession, reset } from "../src/state.mjs";

const SID = "session-1";
const ev = (name, extra = {}) => ({ session_id: SID, hook_event_name: name, cwd: "C:\\proj", ...extra });

beforeEach(() => reset());

test("UserPromptSubmit puts the session in working state", () => {
  applyEvent(ev("UserPromptSubmit"));
  assert.equal(getSession(SID).state, "working");
});

test("Stop puts the session back to idle", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("Stop"));
  assert.equal(getSession(SID).state, "idle");
});

test("PermissionRequest flags the session as needs_you with the tool name", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("PermissionRequest", { tool_name: "Bash" }));
  const s = getSession(SID);
  assert.equal(s.state, "needs_you");
  assert.match(s.reason, /Bash/);
});

test("tool events keep the session working and track progress", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("PreToolUse", { tool_name: "Read" }));
  applyEvent(ev("PostToolUse", { tool_name: "Read" }));
  applyEvent(ev("PreToolUse", { tool_name: "Edit" }));
  const s = getSession(SID);
  assert.equal(s.state, "working");
  assert.equal(s.toolCount, 1);
  assert.equal(s.lastTool, "Edit");
});

test("a new prompt resets per-turn counters", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("PostToolUse"));
  applyEvent(ev("Stop"));
  applyEvent(ev("UserPromptSubmit"));
  assert.equal(getSession(SID).toolCount, 0);
});

test("permission Notification flags needs_you", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("Notification", { notification_type: "permission_prompt", message: "Permission required: Allow Bash tool?" }));
  const s = getSession(SID);
  assert.equal(s.state, "needs_you");
  assert.match(s.reason, /Bash/);
});

test("idle_prompt Notification is NOT an alert — an idle session stays idle", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("Stop"));
  applyEvent(ev("Notification", { notification_type: "idle_prompt", message: "Claude is waiting for your input" }));
  assert.equal(getSession(SID).state, "idle");
});

test("idle_prompt Notification ends a working turn instead of flagging it", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("Notification", { notification_type: "idle_prompt" }));
  assert.equal(getSession(SID).state, "idle");
});

test("idle_prompt never clears a pending permission", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("PermissionRequest", { tool_name: "Bash" }));
  applyEvent(ev("Notification", { notification_type: "idle_prompt" }));
  assert.equal(getSession(SID).state, "needs_you");
});

test("a Notification without notification_type keeps the alert behavior", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("Notification", { message: "something happened" }));
  assert.equal(getSession(SID).state, "needs_you");
});

test("SessionEnd removes the session", () => {
  applyEvent(ev("UserPromptSubmit"));
  applyEvent(ev("SessionEnd"));
  assert.equal(getSession(SID), null);
  assert.equal(snapshot().length, 0);
});

test("events without a session id are ignored", () => {
  applyEvent({ hook_event_name: "Stop" });
  assert.equal(snapshot().length, 0);
});
