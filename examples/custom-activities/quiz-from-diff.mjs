#!/usr/bin/env node
// Example custom activity: generate a flashcard quiz about the CURRENT git
// changes, using Claude (headless `claude -p`). Demonstrates that a custom
// activity is just "any executable that prints JSON" — this one happens to
// call an LLM, so while Claude works on your task, you get quizzed on the
// very diff it is producing.
//
// Declare it in .claude/wyw.json:
//   { "type": "custom", "title": "Quiz from diff",
//     "command": "node examples/custom-activities/quiz-from-diff.mjs" }
//
// Output contract (rendered by the wyw quiz UI):
//   { "title": "...", "cards": [{ "question": "...", "answer": "..." }] }
// On any failure we print an info-shaped JSON instead, so the TUI shows a
// readable card rather than an error.

import { execSync, spawn } from "node:child_process";

const MAX_DIFF_CHARS = 6000;

function info(title, body) {
  process.stdout.write(JSON.stringify({ title, body }));
  process.exit(0);
}

function getDiff() {
  const run = (cmd) => {
    try {
      return execSync(cmd, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return "";
    }
  };
  // Prefer uncommitted work; fall back to the last commit.
  return run("git diff HEAD") || run("git show HEAD --format=");
}

const diff = getDiff().slice(0, MAX_DIFF_CHARS);
if (!diff.trim()) info("Quiz from diff", "No git changes found to quiz you about.");

const prompt = `Here is a git diff of recent changes in my project:

${diff}

Generate a 4-question MULTIPLE-CHOICE quiz that tests whether I actually understood these changes (what changed, why it matters, edge cases). Each question has exactly 4 plausible choices with only one correct; vary the position of the correct one. Answer with ONLY this JSON, no markdown fences, no commentary:
{"title":"Quiz: recent changes","cards":[{"question":"...","choices":["...","...","...","..."],"correct":2},...]}
where "correct" is the 0-based index of the right choice.`;

// The prompt goes through STDIN, not argv: on Windows `claude` is a .cmd
// (which needs a shell), and cmd.exe would mangle a multi-line quoted
// prompt passed as an argument. A constant command string + piped stdin
// is shell-safe on every platform. On timeout, kill the process TREE —
// with shell:true a plain kill would only stop the shell wrapper and
// leave the real `claude` running (and billing).
// Note: with shell:true a MISSING command does not fire the "error" event —
// the shell exits non-zero with the message on stderr, so capture both.
const { out, code, errTail } = await new Promise((resolve) => {
  const child = spawn("claude -p", { shell: true, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
  let acc = "", err = "";
  const timer = setTimeout(() => {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else { try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill(); } catch {} } }
  }, 50_000);
  child.stdout.on("data", (d) => { acc += d; });
  child.stderr.on("data", (d) => { err = (err + d).slice(-400); });
  child.on("close", (code) => { clearTimeout(timer); resolve({ out: acc, code, errTail: err }); });
  child.on("error", (e) => { clearTimeout(timer); resolve({ out: "", code: -1, errTail: String(e?.message ?? e) }); });
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
});
if (!out.trim() && code !== 0) {
  const detail = errTail.split("\n").filter(Boolean).pop() ?? `exit ${code}`;
  info("Quiz from diff", `\`claude\` CLI not found or failed: ${detail}\nInstall Claude Code and make sure \`claude\` is on your PATH.`);
}
if (!out.trim()) info("Quiz from diff", "`claude -p` produced no output (timeout or empty answer). Try again on the next run.");

try {
  // Tolerate markdown fences or stray prose around the JSON: parse from the
  // first "{" to the last "}".
  const start = out.indexOf("{");
  const end = out.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("no JSON object in output");
  const data = JSON.parse(out.slice(start, end + 1));
  // The wyw host normalizes both card shapes; sanity-filter here, and
  // coerce `correct` — LLMs often answer "2" (a string), which the host's
  // normalizeCard would silently turn into "choice 0 is right".
  const cards = (data.cards ?? [])
    .map((c) => (Array.isArray(c?.choices) ? { ...c, correct: Number(c.correct) } : c))
    .filter((c) => c?.question && (
      c.answer ||
      (Array.isArray(c.choices) && c.choices.length >= 2 &&
       Number.isInteger(c.correct) && c.correct >= 0 && c.correct < c.choices.length)
    ));
  if (!cards.length) throw new Error("no cards");
  process.stdout.write(JSON.stringify({ title: data.title ?? "Quiz: recent changes", cards }));
} catch {
  info("Quiz from diff", "Claude answered, but not with valid quiz JSON. Try again on the next run.");
}
