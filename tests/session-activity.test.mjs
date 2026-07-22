import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startSessionActivity, stopSessionActivity, protocolKey } from "../src/session-activity.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SESSION = { id: "s1", cwd: ROOT, state: "working", title: null };

const ECHO = "node examples/custom-activities/echo-activity.mjs";

function makeActivity(command) {
  return { kind: "custom", session: true, title: "t", command, status: "untrusted", proc: null, frame: null, error: null };
}

// Poll instead of hooking onUpdate: protocol messages can arrive before a
// listener is attached, and a missed event must not hang the suite.
async function waitFor(cond, ms = 8000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 25));
  }
}

test("init handshake produces a frame and a title", async () => {
  const activity = makeActivity(ECHO);
  startSessionActivity(activity, ROOT, SESSION, () => {});
  try {
    await waitFor(() => activity.frame?.[0] === "ready p1");
    assert.equal(activity.status, "running");
    assert.equal(activity.title, "echo");
  } finally {
    stopSessionActivity(activity);
  }
});

test("keys are forwarded and frames come back", async () => {
  const activity = makeActivity(ECHO);
  startSessionActivity(activity, ROOT, SESSION, () => {});
  try {
    await waitFor(() => activity.frame?.[0] === "ready p1");
    activity.proc.send({ event: "key", key: "x" });
    await waitFor(() => activity.frame?.[0] === "key:x");
  } finally {
    stopSessionActivity(activity);
  }
});

test("a crashing activity surfaces an error state instead of throwing", async () => {
  const activity = makeActivity('node -e "process.exit(3)"');
  startSessionActivity(activity, ROOT, SESSION, () => {});
  await waitFor(() => activity.status === "error");
  assert.match(activity.error, /exited/);
});

test("stop is idempotent and silences the exit handler", async () => {
  const activity = makeActivity(ECHO);
  startSessionActivity(activity, ROOT, SESSION, () => {});
  await waitFor(() => activity.status === "running");
  stopSessionActivity(activity);
  stopSessionActivity(activity);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(activity.status, "running"); // no late "exited" error overwrite
});

test("scalar JSON output (null) counts as malformed instead of crashing the host", async () => {
  // `null` parses fine, so it used to reach property access and throw.
  const activity = makeActivity('node -e "console.log(null);console.log(null);console.log(null);setInterval(()=>{},1000)"');
  startSessionActivity(activity, ROOT, SESSION, () => {});
  try {
    await waitFor(() => activity.status === "error");
    assert.match(activity.error, /malformed/);
  } finally {
    stopSessionActivity(activity, 0);
  }
});

test("protocolKey maps arrows and control keys, filters escape noise", () => {
  assert.equal(protocolKey("\x1b[A"), "up");
  assert.equal(protocolKey("\x1b[D"), "left");
  assert.equal(protocolKey(" "), "space");
  assert.equal(protocolKey("\r"), "enter");
  assert.equal(protocolKey("\x7f"), "backspace");
  assert.equal(protocolKey("e"), "e");
  assert.equal(protocolKey("\x1b[5~"), null);
  assert.equal(protocolKey("\x03"), null);
});
