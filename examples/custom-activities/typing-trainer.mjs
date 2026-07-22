#!/usr/bin/env node
// Example SESSION activity (protocol v1): a live typing-speed test.
// Fully interactive — it receives every keystroke and pushes frames back.
// See docs/activity-protocol.md for the contract this file implements.
//
// Declare it in .claude/wyw.json:
//   { "type": "custom", "mode": "session", "title": "Typing trainer",
//     "command": "node examples/custom-activities/typing-trainer.mjs" }

import readline from "node:readline";

const SENTENCES = [
  "the quick brown fox jumps over the lazy dog",
  "talk is cheap show me the code",
  "premature optimization is the root of all evil",
  "simplicity is the ultimate sophistication",
  "first solve the problem then write the code",
  "make it work make it right make it fast",
];

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

let target = "";
let typed = "";
let startedAt = null;
let lastWpm = null;
let best = 0;
let done = 0;
let paused = false;

function nextSentence() {
  target = SENTENCES[done % SENTENCES.length];
  typed = "";
  startedAt = null;
}

function render() {
  const progress = target.split("").map((c, i) => {
    if (i >= typed.length) return c;
    return typed[i] === c ? c : "·";
  }).join("");
  const mistakes = typed.split("").filter((c, i) => c !== target[i]).length;
  const lines = [
    { t: `sentences done: ${done} · last: ${lastWpm ?? "—"} wpm · best: ${best} wpm`, style: "dim" },
    "",
    { t: target, style: "bold" },
    { t: progress.slice(0, typed.length) + "▉", style: mistakes ? "red" : "green" },
    "",
    { t: paused ? "" : "type the sentence · mistakes shown as ·", style: "dim" },
  ];
  out({ render: { lines } });
}

function onKey(key) {
  if (paused) return;
  if (key === "backspace") { typed = typed.slice(0, -1); return render(); }
  const char = key === "space" ? " " : key;
  if (char.length !== 1) return;
  if (!startedAt) startedAt = Date.now();
  typed += char;
  if (typed === target) {
    const minutes = (Date.now() - startedAt) / 60000;
    lastWpm = Math.round(target.split(" ").length / minutes);
    best = Math.max(best, lastWpm);
    done += 1;
    nextSentence();
  }
  render();
}

readline.createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  switch (msg.event) {
    case "init": nextSentence(); render(); break;
    case "key": onKey(msg.key); break;
    case "pause": paused = true; render(); break;
    case "resume": paused = false; render(); break;
    case "quit": process.exit(0);
  }
});
