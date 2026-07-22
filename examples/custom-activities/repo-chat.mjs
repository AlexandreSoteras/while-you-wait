#!/usr/bin/env node
// Session activity: chat with a SECOND Claude about this repo while the
// main one works. Each message runs `claude -p` (headless) in the project
// directory, so answers can draw on the actual codebase.
//
//   { "type": "custom", "mode": "session", "title": "Repo chat",
//     "command": "node examples/custom-activities/repo-chat.mjs" }
//
// Type your question, [enter] sends, [backspace] edits. One question at a
// time. WYW_CHAT_CMD overrides the backing command (used by smoke tests).

import { spawn } from "node:child_process";
import readline from "node:readline";

const CHAT_CMD = process.env.WYW_CHAT_CMD || "claude -p";
const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

// With shell:true the child is a shell wrapper — child.kill() would stop
// only the wrapper and leave the real `claude` running (and billing).
function killTree(child) {
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill(); } catch {} }
  }
}

let cwd = process.cwd();
let buffer = "";
let history = [];        // { role: "user" | "assistant", text, err? }
let busy = false;
let spin = 0;
let paused = false;

function render() {
  const lines = [{ t: "Ask a second Claude about this repo — main session keeps working.", style: "dim" }, ""];
  for (const m of history.slice(-6)) {
    const parts = m.text.split("\n").filter((l, i, arr) => l.trim() || (i > 0 && i < arr.length - 1));
    if (m.role === "user") {
      lines.push({ t: "› " + m.text, style: "bold" });
    } else {
      for (const p of parts.slice(0, 10)) lines.push({ t: p, style: m.err ? "red" : "green" });
    }
    lines.push("");
  }
  if (busy) lines.push({ t: `${SPIN[spin % SPIN.length]} thinking…`, style: "yellow" });
  lines.push({ t: `❯ ${buffer}▉`, style: "bold" });
  lines.push({ t: busy ? "waiting for the answer — you can keep typing" : "[enter] send · [backspace] edit", style: "dim" });
  out({ render: { lines } });
}

function send() {
  const q = buffer.trim();
  if (!q || busy) return;
  history.push({ role: "user", text: q });
  buffer = "";
  busy = true;
  render();

  const context = history.slice(-7).map((m) => (m.role === "user" ? "Q: " : "A: ") + m.text).join("\n");
  const prompt = `You are a terminal side-chat helping a developer while their main coding agent works on the repository at ${cwd} (your current directory). Be concise: at most 8 short plain-text lines, no markdown headings or fences. Conversation so far:\n${context}\n\nAnswer the last question.`;

  const child = spawn(CHAT_CMD, { shell: true, cwd, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "ignore"] });
  child.stdin.on("error", () => {});
  let acc = "";
  const timeout = setTimeout(() => killTree(child), 90_000);
  child.stdout.on("data", (d) => { acc += d; });
  child.on("close", (code) => {
    clearTimeout(timeout);
    busy = false;
    const text = acc.trim();
    history.push(text
      ? { role: "assistant", text }
      : { role: "assistant", text: `(no answer — command exited ${code ?? "?"})`, err: true });
    render();
  });
  child.on("error", (err) => {
    clearTimeout(timeout);
    busy = false;
    history.push({ role: "assistant", text: String(err?.message ?? err), err: true });
    render();
  });
  child.stdin.end(prompt);
}

function onKey(key) {
  if (paused) return;
  if (key === "enter") return send();
  if (key === "backspace") { buffer = buffer.slice(0, -1); return render(); }
  const char = key === "space" ? " " : key;
  if (char.length === 1) { buffer += char; render(); }
}

setInterval(() => { if (busy) { spin++; render(); } }, 250);

readline.createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  switch (msg.event) {
    case "init": cwd = msg.session?.cwd ?? cwd; render(); break;
    case "key": onKey(msg.key); break;
    case "pause": paused = true; break;
    case "resume": paused = false; break;
    case "quit": process.exit(0);
  }
});
