// Session state machine. Each Claude Code session (keyed by session_id)
// is in one of three states, inferred from lifecycle hook events:
//
//   working    — Claude is thinking / running tools  → activities are ON
//   needs_you  — Claude waits for the user (permission, notification)
//   idle       — the turn is over, back to the user
//
// Sessions that stop emitting events are pruned after STALE_MS.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { t } from "./i18n.mjs";

const STALE_MS = 2 * 60 * 60 * 1000; // 2h
// A hook-driven session whose events AND transcript both went quiet this
// long is assumed killed mid-turn (terminal closed, process killed): no Stop
// event will ever come, so demote it instead of showing "working" for hours.
// Chosen above Claude Code's default 120s tool timeout; a longer silent tool
// call may briefly show idle, and the next hook event self-corrects.
const STUCK_WORKING_MS = 150_000;

const sessions = new Map();

// Transcript paths are later opened and read (titles); only accept paths
// under ~/.claude so a spoofed event can never turn the daemon into a
// file-read oracle for arbitrary files.
const CLAUDE_DIR = path.join(os.homedir(), ".claude") + path.sep;
function safeTranscriptPath(p) {
  if (!p) return null;
  const resolved = path.resolve(String(p));
  const norm = (x) => (process.platform === "win32" ? x.toLowerCase() : x);
  return norm(resolved).startsWith(norm(CLAUDE_DIR)) ? resolved : null;
}

// Ring buffer of recent raw events — the debugging tool for "why is this
// session in that state?". Served by /api/state?debug=1.
const recentEvents = [];
export function eventLog() {
  return recentEvents;
}

export function applyEvent(payload) {
  const id = payload?.session_id;
  const event = payload?.hook_event_name;
  if (!id || !event) return null;

  recentEvents.push({
    t: Date.now(),
    session: id,
    event,
    tool: payload.tool_name ?? undefined,
    type: payload.notification_type ?? undefined,
  });
  if (recentEvents.length > 100) recentEvents.shift();

  if (event === "SessionEnd") {
    sessions.delete(id);
    ended.add(id); // discovery must not resurrect a cleanly-ended session
    if (ended.size > 500) ended.delete(ended.values().next().value); // FIFO bound
    return null;
  }

  const now = Date.now();
  const s = sessions.get(id) ?? {
    id,
    cwd: null,
    state: "idle",
    reason: null,
    lastTool: null,
    toolCount: 0,
    firstSeenAt: now,
    startedAt: now,
    updatedAt: now,
  };

  s.seeded = false; // a real hook event: the live source of truth takes over
  if (payload.cwd) s.cwd = payload.cwd;
  const transcript = safeTranscriptPath(payload.transcript_path);
  if (transcript) s.transcriptPath = transcript;

  switch (event) {
    case "SessionStart": // not hooked by default (see hooks.json) — forward-compat
      s.state = "idle";
      s.reason = null;
      break;
    case "UserPromptSubmit":
      s.state = "working";
      s.reason = null;
      s.startedAt = now;
      s.toolCount = 0;
      s.lastTool = null;
      break;
    case "PreToolUse":
      s.state = "working";
      s.lastTool = payload.tool_name ?? s.lastTool;
      break;
    case "PostToolUse":
      s.state = "working";
      s.toolCount += 1;
      break;
    case "PermissionRequest":
      s.state = "needs_you";
      s.reason = payload.tool_name
        ? t("permission_requested", { tool: payload.tool_name })
        : t("permission_requested_generic");
      break;
    case "Notification": {
      // notification_type separates real "needs you" conditions (permission
      // prompts, elicitation dialogs) from informational ones: idle_prompt
      // just means "the turn is over, waiting for your next prompt" — that
      // is idle, not an alert. Unknown/absent types keep the alert behavior.
      const informational = ["idle_prompt", "auth_success", "agent_completed", "elicitation_complete"];
      if (informational.includes(payload.notification_type)) {
        if (s.state === "working") { s.state = "idle"; s.reason = null; }
        // idle stays idle; needs_you stays needs_you (a pending permission is still pending)
      } else {
        s.state = "needs_you";
        s.reason = payload.message ?? t("notification_fallback");
      }
      break;
    }
    case "Stop":
      s.state = "idle";
      s.reason = null;
      break;
    default:
      // Unknown events still refresh the session timestamp.
      break;
  }

  s.updatedAt = now;
  sessions.set(id, s);
  return s;
}

export function snapshot() {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - s.updatedAt > STALE_MS) { sessions.delete(id); continue; }
    if (!s.seeded && s.state === "working" && now - s.updatedAt > STUCK_WORKING_MS) {
      let transcriptFresh = false;
      if (s.transcriptPath) {
        try { transcriptFresh = now - fs.statSync(s.transcriptPath).mtimeMs < STUCK_WORKING_MS; } catch {}
      }
      if (!transcriptFresh) { s.state = "idle"; s.reason = null; }
    }
  }
  return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getSession(id) {
  return sessions.get(id) ?? null;
}

const ended = new Set();

// Seed a session found by transcript discovery. Never overrides live hook
// data and never resurrects a session that ended cleanly.
export function seedSession({ id, cwd, transcriptPath, mtimeMs }) {
  if (!id || sessions.has(id) || ended.has(id)) return;
  const transcript = safeTranscriptPath(transcriptPath);
  sessions.set(id, {
    id,
    cwd: cwd ?? null,
    state: "idle",
    reason: null,
    lastTool: null,
    toolCount: 0,
    seeded: true, // no hook event seen yet: state is inferred, not observed
    firstSeenAt: mtimeMs ?? Date.now(),
    startedAt: mtimeMs ?? Date.now(),
    updatedAt: mtimeMs ?? Date.now(),
    ...(transcript ? { transcriptPath: transcript } : {}),
  });
}

// For seeded sessions (no hooks installed in that project, or none fired
// yet), infer activity from transcript freshness: Claude writes the
// transcript continuously while it works.
const SEED_FRESH_MS = 20_000;
export function updateSeed(id, mtimeMs) {
  const s = sessions.get(id);
  if (!s?.seeded) return;
  const working = Date.now() - mtimeMs < SEED_FRESH_MS;
  if (working && s.state !== "working") {
    s.state = "working";
    s.startedAt = mtimeMs;
  } else if (!working && s.state === "working") {
    s.state = "idle";
  }
  s.updatedAt = Math.max(s.updatedAt, mtimeMs);
}

export function reset() {
  sessions.clear();
}
