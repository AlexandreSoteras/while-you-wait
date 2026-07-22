// Session activities (protocol v1): a long-running external process that IS
// the activity. JSON Lines over stdio — see docs/activity-protocol.md.
// The host forwards keys and lifecycle events; the process pushes frames.

import { spawn, execFile, execFileSync } from "node:child_process";
import readline from "node:readline";

const PROTOCOL = 1;
const BELL_COOLDOWN_MS = 5000;
const MAX_FRAME_LINES = 40;
const MAX_LINE_CHARS = 400; // per line/segment — frames are re-broadcast on every SSE tick

// With shell:true the direct child is a shell wrapper (cmd.exe on Windows,
// /bin/sh elsewhere): child.kill() would terminate only the wrapper and
// orphan the real activity. Kill the whole tree — taskkill /T on Windows,
// process-group signal on POSIX (children are spawned detached there so the
// group id is the wrapper's pid). `sync` is for daemon shutdown, where
// timers and async callbacks would never get to run.
export function killTree(child, { sync = false } = {}) {
  if (process.platform === "win32") {
    const args = ["/pid", String(child.pid), "/T", "/F"];
    if (sync) { try { execFileSync("taskkill", args, { stdio: "ignore" }); } catch {} }
    else execFile("taskkill", args, () => {});
  } else {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill(); } catch {} }
  }
}

export function startSessionActivity(activity, cwd, session, onUpdate) {
  const child = spawn(activity.command, {
    cwd,
    shell: true,
    windowsHide: true,
    detached: process.platform !== "win32", // own process group -> killable as a tree
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => {}); // EPIPE from a dying child arrives async — never fatal
  const proc = {
    child,
    alive: true,
    malformed: 0,
    stderrTail: [],
    lastBell: 0,
    lastState: session.state,
    lastPaused: false,
    send(msg) {
      if (!proc.alive) return;
      try { child.stdin.write(JSON.stringify(msg) + "\n"); } catch { /* dying pipe */ }
    },
  };
  activity.proc = proc;
  activity.status = "running";
  activity.error = null;
  activity.frame = [{ t: "starting…", style: "dim" }];

  function fail(reason) {
    if (!proc.alive) return;
    proc.alive = false;
    killTree(child);
    const err = proc.stderrTail.filter(Boolean).slice(-2).join(" | ");
    activity.status = "error";
    activity.error = reason + (err ? ` — stderr: ${err}` : "");
    onUpdate();
  }

  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    if (!proc.alive) return; // a replacement instance owns `activity` now
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      if (++proc.malformed >= 3) fail("activity sent malformed JSON 3 times");
      return;
    }
    // `null` and other scalars are valid JSON — treat them as malformed too.
    if (!msg || typeof msg !== "object") {
      if (++proc.malformed >= 3) fail("activity sent malformed JSON 3 times");
      return;
    }
    if (Array.isArray(msg.render?.lines)) activity.frame = msg.render.lines.slice(0, MAX_FRAME_LINES).map(clampLine);
    if (typeof msg.title === "string" && msg.title.trim()) activity.title = msg.title.trim();
    if (msg.bell && Date.now() - proc.lastBell > BELL_COOLDOWN_MS) {
      proc.lastBell = Date.now();
      activity.bellPending = true; // picked up by the next broadcast frame
    }
    if (msg.error) return fail(String(msg.error));
    onUpdate();
  });

  child.stderr.on("data", (d) => {
    proc.stderrTail.push(...String(d).split("\n"));
    proc.stderrTail = proc.stderrTail.slice(-10);
  });
  child.on("exit", (code) => fail(`activity exited (code ${code ?? "?"})`));
  child.on("error", (err) => fail(String(err?.message ?? err)));

  proc.send({
    event: "init",
    protocol: PROTOCOL,
    width: 72, // actual usable columns after the TUI's indent — long lines wrap
    height: 16,
    session: sessionPayload(session),
  });
  return proc;
}

export function sessionPayload(session) {
  return {
    id: session.id,
    cwd: session.cwd,
    state: session.state,
    title: session.title ?? null,
    transcript_path: session.transcriptPath ?? null,
  };
}

// graceMs 0 kills synchronously — used at daemon shutdown, where a
// setTimeout would never fire before the process exits.
export function stopSessionActivity(activity, graceMs = 2000) {
  const proc = activity.proc;
  if (!proc?.alive) return;
  try { proc.child.stdin.write(JSON.stringify({ event: "quit" }) + "\n"); } catch {}
  proc.alive = false; // exit handler stays quiet from here on
  if (graceMs <= 0) killTree(proc.child, { sync: true });
  else setTimeout(() => killTree(proc.child), graceMs);
}

// Clamp one frame line to sane sizes — a hostile or buggy activity must not
// be able to balloon every SSE payload with a megabyte line — and strip
// control chars: a stray \r (CRLF worktree content) makes the TUI's
// pad/overwrite rendering corrupt the whole row.
const cleanText = (s) => String(s).replace(/[\x00-\x08\x0a-\x1f\x7f]/g, "").slice(0, MAX_LINE_CHARS);
function clampLine(line) {
  if (typeof line === "string") return cleanText(line);
  if (Array.isArray(line)) return line.slice(0, 24).map(clampLine);
  if (line && typeof line === "object") return { ...line, t: cleanText(line.t ?? "") };
  return String(line ?? "");
}

// Map raw terminal input to protocol key names. Returns null for keys that
// must not reach activities (unmapped control sequences).
export function protocolKey(raw) {
  const named = {
    "\x1b[A": "up", "\x1b[B": "down", "\x1b[C": "right", "\x1b[D": "left",
    " ": "space", "\r": "enter", "\x7f": "backspace", "\b": "backspace",
  };
  if (named[raw]) return named[raw];
  if (raw.length === 1 && raw >= " ") return raw;
  return null;
}
