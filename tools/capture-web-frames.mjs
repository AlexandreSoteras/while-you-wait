// Deterministic web-demo capture: drive the embedded activity host with a
// scripted timeline, record every broadcast frame with real timestamps,
// and emit one styled HTML file per frame + a durations manifest.
// Run with cwd = the wyw repo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The published demo is English, and the scripted timeline waits on English
// frame markers — pin the language before the host is imported.
process.env.WYW_LANG = "en";

const OUT = path.join(process.cwd(), ".demo-frames");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const { applyEvent, getSession } = await import(`file://${process.cwd()}/src/state.mjs`.replace(/\\/g, "/"));
const host = await import(`file://${process.cwd()}/src/host.mjs`.replace(/\\/g, "/"));

const CWD = process.cwd();
const ev = (name, extra = {}) => applyEvent({ session_id: "demo", hook_event_name: name, cwd: CWD, ...extra });

// Latest broadcast frame + fixed-grid sampling: a real session's status bar
// lives (tool counter climbing) even when the activity itself is static, so
// we sample every 50ms and dedup identical renders afterwards — playback is
// exactly real time with all the life the real web client shows.
let latest = null;
host.subscribe("demo", {
  write(payload) {
    const line = payload.split("\n").find((l) => l.startsWith("data: "));
    if (line) latest = JSON.parse(line.slice(6));
  },
  end() {},
});
const captured = [];
const sampler = setInterval(() => {
  const s = getSession("demo") ?? {};
  captured.push({
    t: Date.now(), frame: latest,
    state: s.state ?? "idle", lastTool: s.lastTool ?? null, toolCount: s.toolCount ?? 0,
  });
}, 50);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = (k) => host.handleKey("demo", k);
// A completed tool call: PostToolUse bumps the counter, PreToolUse names the
// next tool — exactly the event pair a real working session produces.
const tool = (name) => { ev("PostToolUse"); ev("PreToolUse", { tool_name: name }); };
const type = async (text, ms = 85) => {
  for (const ch of text) { key(ch === " " ? "space" : ch); await sleep(ms); }
};
// Wait until the latest broadcast frame contains one of the markers — used
// to make sure an external session activity finished starting before we
// type into it (a cold child process can take seconds on Windows; keys sent
// before its init render would race the spawn). Returns the matched marker.
const until = async (markers, timeoutMs = 8000) => {
  const list = [].concat(markers);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const flat = JSON.stringify(latest?.lines ?? "");
    const hit = list.find((m) => flat.includes(m));
    if (hit) return hit;
    await sleep(50);
  }
  throw new Error(`timed out waiting for frame marker: ${list.join(" | ")}`);
};

// Tour of the first four activities, ending on the typing trainer where the
// needs-you interruption lands mid-sentence — the signature demo beat.
ev("UserPromptSubmit");
tool("Read");
await sleep(1300);
key("space");            // quiz: reveal flashcard answer
await sleep(800);
tool("Grep");
await sleep(900);
key("1");                // knew it -> MC card
await sleep(1000);
tool("Read");
await sleep(700);
key("2");                // answer MC (correct)
await sleep(1300);
key("+");                // info tab
await sleep(700);
tool("Edit");
await sleep(1200);
key("+");                // snake tab — quick pass, game ticks on its own
await sleep(700);
key("up");
await sleep(500);
tool("Edit");
await sleep(600);
key("+");                // typing trainer — session activity spawns
// A fresh machine (or a re-hashed script) shows the trust prompt first:
// approve it, then wait for the trainer's first render.
if (await until(["type the sentence", "trust & run"]) === "trust & run") {
  key("y");
  await until("type the sentence");
}
await sleep(900);
await type("the quick brown ");
ev("PermissionRequest", { tool_name: "Bash" }); // Claude needs you mid-word
await sleep(2200);
key("enter");            // unlock — resume propagates via the 1s loop
await sleep(1300);
ev("UserPromptSubmit");  // permission answered — Claude resumes
tool("Bash");
await type("fox jumps over the lazy dog"); // finish -> wpm score
await sleep(500);
tool("Read");
await sleep(1700);

clearInterval(sampler);

// ---------- render ----------
const COLORS = { bold: "#fff", dim: "#8a8a8a", green: "#87d787", red: "#ff8787", yellow: "#d7af5f", blue: "#87afff", gray: "#8a8a8a" };
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const seg = (l) => {
  if (typeof l === "string") return esc(l);
  const col = COLORS[l?.style] ?? "#c8ccd4";
  const w = l?.style === "bold" ? "font-weight:bold;" : "";
  const o = l?.style === "dim" ? "opacity:.55;" : "";
  return `<span style="color:${col};${w}${o}">${esc(l?.t ?? "")}</span>`;
};
const line = (l) => (Array.isArray(l) ? l.map(seg).join("") : seg(l));

function page({ frame, state, lastTool, toolCount }) {
  const status = state === "working"
    ? `<div style="background:#3d3f78;color:#fff;padding:5px 14px;font-weight:bold">CLAUDE IS WORKING — ${esc(lastTool ?? "thinking")} · ${toolCount} tool calls</div>`
    : state === "needs_you"
      ? `<div style="background:#d70000;color:#fff;padding:5px 14px;font-weight:bold">⚠ CLAUDE NEEDS YOU — Permission requested: Bash</div>`
      : `<div style="color:#8a8a8a;padding:5px 14px">Claude is idle — back to you.</div>`;
  // Believable session fleet with explicit names; the first one is the
  // session being driven, the others give the multi-session context.
  const dotFor = (s) => (s === "working" ? "🔵" : s === "needs_you" ? "🔴" : "⚪");
  const fleet = [
    { name: "api-refactor", state, selected: true },
    { name: "fix-login-bug", state: "working", selected: false },
    { name: "docs-site", state: "idle", selected: false },
  ];
  const chip = `<div style="padding:7px 14px;border-bottom:1px solid #252b38">` + fleet.map((f) => {
    const color = f.state === "needs_you" ? "#ff8787" : f.selected ? "#fff" : "#8a8a8a";
    const weight = f.selected || f.state === "needs_you" ? "bold" : "normal";
    return `<span style="color:${color};font-weight:${weight};margin-right:18px">${dotFor(f.state)} ${f.name}${f.state === "needs_you" ? "!" : ""}</span>`;
  }).join("") + `</div>`;
  const tabs = (frame.tabs ?? []).map((t) => t.active
    ? `<span style="color:#d7af5f;font-weight:bold">[${esc(t.t)}]</span>`
    : `<span style="color:#8a8a8a"> ${esc(t.t)} </span>`).join(" ");
  const body = (frame.lines ?? []).map(line).join("\n");
  return `<!DOCTYPE html><html><head><style>html,body{overflow:hidden}::-webkit-scrollbar{display:none}</style></head><body style="margin:0;background:#0d1017;font-family:Consolas,monospace;font-size:13px;color:#c8ccd4">
<div style="padding:7px 14px;border-bottom:1px solid #252b38"><b style="color:#fff">while-you-wait</b> <span style="color:#8a8a8a;font-size:11px">· your agent is working — make the wait worth it · web client</span></div>
${chip}${status}
<div style="padding:8px 14px 0;color:#8a8a8a">${tabs}</div>
<pre style="margin:0;padding:8px 14px 14px;line-height:1.2;white-space:pre">${body}</pre>
</body></html>`;
}

// Real-time playback: collapse consecutive samples whose rendered content is
// identical, keep the exact measured gaps as durations — no cap, no
// downsampling, so the GIF runs at exactly the speed it was captured.
const frames = [];
let lastKey = null;
for (const c of captured) {
  const k = JSON.stringify([c.frame, c.state, c.lastTool, c.toolCount]);
  if (k === lastKey) continue;
  lastKey = k;
  frames.push(c);
}
const manifest = [];
frames.forEach((f, i) => {
  const file = `f${String(i).padStart(3, "0")}`;
  fs.writeFileSync(path.join(OUT, `${file}.html`), page(f));
  const next = frames[i + 1];
  manifest.push({ file, duration: next ? (next.t - f.t) / 1000 : 1.5 });
});
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
console.log(`frames: ${frames.length} (raw: ${captured.length}) · total duration: ${manifest.reduce((a, m) => a + m.duration, 0).toFixed(1)}s`);
host.shutdownHost();
process.exit(0);
