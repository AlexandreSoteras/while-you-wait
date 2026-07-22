#!/usr/bin/env node
// Session activity: LIVE REVIEW of what Claude is doing to your repo.
// Every 2s it re-reads the git diff and shows the changes hunk by hunk —
// so you review the agent's work WHILE it works. Flag hunks to discuss;
// notes are written to .claude/wyw-review.md, ready to paste back to Claude
// when it hands over.
//
//   { "type": "custom", "mode": "session", "title": "Live review",
//     "command": "node examples/custom-activities/diff-review.mjs" }
//
// Keys: n/p = next/previous hunk · j/k = scroll · o = mark ok
//       x = flag for discussion · w = write notes file

import { execSync } from "node:child_process";
import crypto from "node:crypto";
import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";

const NOTES_FILE = path.join(".claude", "wyw-review.md");
const VISIBLE_LINES = 11;
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

let hunks = [];            // { file, header, lines }
let idx = 0;
let scroll = 0;
let paused = false;
let hidden = false;        // tab not visible: skip the 2s git polling
let lastDiff = null;
let untracked = [];        // new files the agent created (not in `git diff`)
let savedAt = null;
const marks = new Map();   // hunk key -> "ok" | "flag"

// Marks are keyed on the hunk's CONTENT (file + its changed lines), not its
// position: when the agent edits earlier in the file, later hunk headers
// are renumbered and a position key would orphan every mark.
const keyOf = (h) => {
  const changed = h.lines.filter((l) => /^[+-]/.test(l)).join("\n");
  return `${h.file}|${crypto.createHash("sha1").update(changed).digest("hex").slice(0, 12)}`;
};

function git(cmd) {
  try {
    return execSync(cmd, { encoding: "utf8", maxBuffer: 10_000_000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function readDiff() {
  // `git diff HEAD` fails on an unborn branch (fresh `git init`, common when
  // the agent is bootstrapping a project) — fall back to worktree-vs-index.
  return git("git diff HEAD") ?? git("git diff");
}

function parse(diff) {
  const res = [];
  let file = "?";
  let cur = null;
  for (const raw of String(diff ?? "").split("\n")) {
    const line = raw.replace(/\r$/, ""); // CRLF worktrees: a stray \r corrupts terminal rendering
    if (line.startsWith("diff --git")) {
      // Quoted form ("a/café menu.txt") appears for unicode/space filenames.
      file = (line.match(/ "?b\/(.+?)"?$/) ?? [])[1] ?? "?";
      cur = null;
    } else if (line.startsWith("@@")) {
      cur = { file, header: line, lines: [] };
      res.push(cur);
    } else if (cur && line) {
      // Everything after a hunk header belongs to the hunk: real diff lines
      // always start with +, -, space or backslash — file headers like
      // `---`/`+++` only occur BEFORE the first @@, where cur is null.
      // (A deleted `-- SQL comment` renders as `--- SQL comment`: content,
      // not a header. Pure "" is the split artifact of the trailing \n.)
      cur.lines.push(line);
    }
  }
  return res;
}

function refresh() {
  if (hidden) return; // nobody is looking — don't shell out every 2s
  const diff = readDiff();
  const others = git("git ls-files --others --exclude-standard");
  const newFiles = others ? others.split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean) : [];
  if (diff === lastDiff && String(newFiles) === String(untracked)) return;
  const prevKey = hunks[idx] ? keyOf(hunks[idx]) : null;
  lastDiff = diff;
  untracked = newFiles;
  hunks = parse(diff);
  // Follow the hunk the reader was on (its position may have shifted).
  const followed = prevKey ? hunks.findIndex((h) => keyOf(h) === prevKey) : -1;
  if (followed !== -1) idx = followed;
  else if (idx >= hunks.length) { idx = Math.max(0, hunks.length - 1); scroll = 0; }
  const h = hunks[idx];
  if (h) scroll = Math.min(scroll, Math.max(0, h.lines.length - VISIBLE_LINES));
  // Prune marks whose hunks no longer exist so the tallies stay honest.
  const live = new Set(hunks.map(keyOf));
  for (const k of marks.keys()) if (!live.has(k)) marks.delete(k);
  render();
}

// Binary-only changes produce a diff with no @@ hunks — list the touched
// files instead of pretending the tree is clean.
function changedFiles() {
  return String(lastDiff ?? "").split("\n")
    .filter((l) => l.startsWith("diff --git"))
    .map((l) => (l.match(/ "?b\/(.+?)"?$/) ?? [])[1] ?? "?");
}

function render() {
  if (lastDiff === null) {
    return out({ render: { lines: [{ t: "Not a git repository — nothing to review here.", style: "red" }] } });
  }
  if (!hunks.length) {
    const files = changedFiles();
    const lines = [];
    if (files.length) {
      lines.push({ t: "Changed files (no reviewable text hunks — binary or mode changes):", style: "dim" });
      for (const f of files.slice(0, 8)) lines.push({ t: `  ${f}`, style: "yellow" });
    } else {
      lines.push({ t: "Working tree clean — Claude hasn't changed anything yet.", style: "dim" });
      lines.push({ t: "Hunks will appear here live, as the agent edits files.", style: "dim" });
    }
    if (untracked.length) {
      lines.push("");
      lines.push({ t: `New files (untracked, content not diffed): ${untracked.slice(0, 6).join(", ")}${untracked.length > 6 ? "…" : ""}`, style: "green" });
    }
    return out({ render: { lines } });
  }
  const h = hunks[idx];
  const mark = marks.get(keyOf(h));
  const flagged = hunks.filter((x) => marks.get(keyOf(x)) === "flag").length;
  const oks = hunks.filter((x) => marks.get(keyOf(x)) === "ok").length;
  const lines = [
    { t: `hunk ${idx + 1}/${hunks.length} · ${h.file} · ✓ ${oks} ok · ⚑ ${flagged} flagged${savedAt ? ` · saved ${savedAt}` : ""}${untracked.length ? ` · +${untracked.length} new file${untracked.length > 1 ? "s" : ""}` : ""}`, style: "dim" },
    { t: h.header, style: "yellow" },
  ];
  for (const l of h.lines.slice(scroll, scroll + VISIBLE_LINES)) {
    lines.push(l.startsWith("+") ? { t: l, style: "green" } : l.startsWith("-") ? { t: l, style: "red" } : { t: l || " " });
  }
  const more = h.lines.length - scroll - VISIBLE_LINES;
  if (more > 0) lines.push({ t: `… ${more} more lines — j to scroll`, style: "dim" });
  lines.push("");
  const markLabel = mark === "ok" ? "✓ marked ok · " : mark === "flag" ? "⚑ flagged · " : "";
  lines.push({ t: `${markLabel}[n/p] hunk  [j/k] scroll  [o] ok  [x] flag  [w] write notes`, style: "dim" });
  out({ render: { lines } });
}

function writeNotes() {
  const flagged = hunks.filter((h) => marks.get(keyOf(h)) === "flag");
  const body = flagged.length
    ? flagged.map((h) => `## ${h.file} — \`${h.header.trim()}\`\n\n\`\`\`diff\n${h.lines.join("\n")}\n\`\`\`\n`).join("\n")
    : "_No flagged hunks._\n";
  const md = `# Review notes (while-you-wait)\n\nHunks flagged while reviewing Claude's work live. Paste the relevant ones back to Claude.\n\n${body}`;
  try {
    fs.mkdirSync(path.dirname(NOTES_FILE), { recursive: true });
    fs.writeFileSync(NOTES_FILE, md);
    savedAt = new Date().toTimeString().slice(0, 5);
  } catch { /* read-only fs: keep going */ }
  render();
}

function onKey(key) {
  if (paused || !hunks.length) return;
  const h = hunks[idx];
  if (key === "n") { idx = (idx + 1) % hunks.length; scroll = 0; }
  else if (key === "p") { idx = (idx - 1 + hunks.length) % hunks.length; scroll = 0; }
  else if (key === "j") { scroll = Math.min(scroll + 3, Math.max(0, h.lines.length - VISIBLE_LINES)); }
  else if (key === "k") { scroll = Math.max(0, scroll - 3); }
  else if (key === "o") { marks.get(keyOf(h)) === "ok" ? marks.delete(keyOf(h)) : marks.set(keyOf(h), "ok"); }
  else if (key === "x") { marks.get(keyOf(h)) === "flag" ? marks.delete(keyOf(h)) : marks.set(keyOf(h), "flag"); }
  else if (key === "w") { return writeNotes(); }
  else return;
  render();
}

readline.createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  switch (msg.event) {
    case "init": refresh(); render(); setInterval(refresh, 2000); break;
    case "key": onKey(msg.key); break;
    case "pause": paused = true; break;
    case "resume": paused = false; break;
    case "hidden": hidden = true; break;
    case "visible": hidden = false; refresh(); break;
    // Only write the notes file if the user actually marked something —
    // never leave droppings in projects that were merely glanced at.
    case "quit": if (marks.size) writeNotes(); process.exit(0);
  }
});
