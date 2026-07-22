// Terminal client of the wyw activity host. The daemon runs the activities
// (src/host.mjs) and streams frames; this TUI renders them in ANSI and
// sends named keys back. The web client (web/index.html) is its sibling.
//
//   node src/tui.mjs --demo     embedded host + simulated sessions (no daemon)
//   node src/tui.mjs            live mode, connects to the daemon
//
// Keys: tab = next session · + / - = next/previous activity · a = auto-follow
//       q / ctrl+c = quit (ctrl+c only while an activity owns the keyboard)
//       everything else goes to the active activity (quiz, games, chat…)
//
// Focus switching (tmux only, OPT-IN — off by default): --auto-focus or
// WYW_TMUX_FOCUS=on. Hard pause: --strict-pause or WYW_STRICT_PAUSE=on
// (enforced by the host process).

import { execFile } from "node:child_process";
import { protocolKey } from "./session-activity.mjs";
import { sessionLabels } from "./labels.mjs";
import { lang, setLang, t } from "./i18n.mjs";
import { readToken } from "./token.mjs";

const PORT = Number(process.env.WYW_PORT ?? 4599);
const BASE = `http://127.0.0.1:${PORT}`;
const WIDTH = 78;

const argv = process.argv.slice(2);
const DEMO = argv.includes("--demo");
const TMUX_FOCUS =
  Boolean(process.env.TMUX) &&
  (argv.includes("--auto-focus") || process.env.WYW_TMUX_FOCUS === "on");
if (argv.includes("--strict-pause")) process.env.WYW_STRICT_PAUSE = "on"; // read by the embedded host in demo

const authHeaders = () => ({ "x-wyw-token": readToken() ?? "" });

// ---------- ANSI ----------
const ESC = "\x1b[";
const style = {
  reset: `${ESC}0m`, bold: `${ESC}1m`, dim: `${ESC}2m`,
  blue: `${ESC}38;5;111m`, green: `${ESC}38;5;114m`, red: `${ESC}38;5;210m`,
  yellow: `${ESC}38;5;179m`, gray: `${ESC}38;5;245m`,
  bgRed: `${ESC}48;5;160m${ESC}38;5;231m`, bgBlue: `${ESC}48;5;61m${ESC}38;5;231m`,
};
const hideCursor = `${ESC}?25l`;
const showCursor = `${ESC}?25h`;
const clear = `${ESC}H${ESC}J`;
const visLen = (s) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").length;
const pad = (s, w = WIDTH) => s + " ".repeat(Math.max(0, w - visLen(s)));

function styled(line) {
  if (Array.isArray(line)) return line.map(styled).join(""); // segment lines
  if (typeof line === "string") return line;
  const col = line?.style && style[line.style] ? style[line.style] : "";
  const bold = line?.style === "bold" ? style.bold : "";
  return `${bold}${col}${line?.t ?? ""}${col || bold ? style.reset : ""}`;
}

// ---------- state ----------
const state = {
  sessions: [],
  selectedId: null,
  autoFollow: true,
  frame: null,        // latest frame from the host for selectedId
  demoTick: 0,
};

const PRIORITY = { needs_you: 0, working: 1, idle: 2 };
function pickPriority(sessions) {
  return [...sessions].sort((a, b) =>
    (PRIORITY[a.state] ?? 3) - (PRIORITY[b.state] ?? 3) || b.updatedAt - a.updatedAt,
  )[0] ?? null;
}
const selected = () => state.sessions.find((s) => s.id === state.selectedId) ?? null;

function updateSelection() {
  const current = selected();
  if (!state.autoFollow && current) return;
  const best = pickPriority(state.sessions);
  if (!current) { setSelected(best?.id ?? null); return; }
  if (best && (PRIORITY[best.state] ?? 3) < (PRIORITY[current.state] ?? 3)) setSelected(best.id);
}

// ---------- host transport (live: daemon HTTP/SSE · demo: embedded host) ----------
let demoHost = null;
let streamReq = null;
let streamedId = null;

async function fetchSessions() {
  if (DEMO) return demoHost.demoSessions();
  try {
    const res = await fetch(`${BASE}/api/state`, { headers: authHeaders(), signal: AbortSignal.timeout(900) });
    const data = await res.json();
    // The daemon's language is the shared truth (another client may have
    // switched it) — adopt it so chrome and frames never disagree.
    if (data.lang && data.lang !== lang()) setLang(data.lang);
    return data.sessions ?? [];
  } catch {
    return [];
  }
}

function sendKey(key) {
  if (!key || !state.selectedId) return;
  if (DEMO) return demoHost.handleKey(state.selectedId, key);
  fetch(`${BASE}/api/activity/key`, {
    method: "POST",
    headers: { ...authHeaders(), "content-type": "application/json" },
    body: JSON.stringify({ session: state.selectedId, key }),
    signal: AbortSignal.timeout(900),
  }).catch(() => {});
}

function onFramePayload(text) {
  for (const part of text.split("\n\n")) {
    const line = part.split("\n").find((l) => l.startsWith("data: "));
    if (!line) continue;
    try {
      state.frame = JSON.parse(line.slice(6));
      if (state.frame.bell) process.stdout.write("\x07"); // activity rang its protocol bell
      render();
    } catch {}
  }
}

function setSelected(id) {
  if (id === state.selectedId && (DEMO || streamedId === id)) return;
  state.selectedId = id;
  state.frame = null;
  if (DEMO) {
    if (id) demoHost.watch(id, onFramePayload);
    return;
  }
  streamReq?.destroy();
  streamReq = null;
  streamedId = null;
  if (!id) return;
  import("node:http").then(({ default: http }) => {
    if (state.selectedId !== id) return;
    const req = http.get(
      `${BASE}/api/activity/stream?session=${encodeURIComponent(id)}&token=${encodeURIComponent(readToken() ?? "")}`,
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          buf += chunk;
          const cut = buf.lastIndexOf("\n\n");
          if (cut === -1) return;
          onFramePayload(buf.slice(0, cut + 2));
          buf = buf.slice(cut + 2);
        });
        res.on("end", () => { if (streamedId === id) { streamedId = null; } });
      },
    );
    req.on("error", () => { if (streamedId === id) streamedId = null; });
    streamReq = req;
    streamedId = id;
  });
}

// ---------- tmux focus (opt-in) ----------
let autoSwitched = false;
const tmux = (args) => execFile("tmux", args, () => {});
function focusClaude() {
  if (!TMUX_FOCUS) return;
  execFile("tmux", ["display-message", "-p", "#{pane_id}"], (err, out) => {
    if (!err && out.trim() === process.env.TMUX_PANE) { tmux(["last-pane"]); autoSwitched = true; }
  });
}
function focusTui() {
  if (!TMUX_FOCUS || !autoSwitched) return;
  autoSwitched = false;
  tmux(["select-pane", "-t", process.env.TMUX_PANE]);
}

// ---------- rendering ----------
let spinFrame = 0;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const DOT = { working: `${style.blue}●${style.reset}`, needs_you: `${style.red}●${style.reset}`, idle: `${style.gray}●${style.reset}` };

function render() {
  const s = selected();
  const f = state.frame;
  const lines = [];
  const rule = style.gray + "─".repeat(WIDTH) + style.reset;

  lines.push(pad(`${style.bold}while-you-wait${style.reset}  ${style.gray}${t("tagline")}${style.reset}`));
  lines.push(rule);

  if (!state.sessions.length) {
    lines.push(pad(`${style.gray}${t("no_sessions")}${style.reset}`));
  } else {
    const labels = sessionLabels(state.sessions);
    const chips = state.sessions.map((x) => {
      const name = labels.get(x.id);
      const label = x.state === "needs_you" ? `${style.red}${style.bold}${name}!${style.reset}` : x.id === state.selectedId ? `${style.bold}${name}${style.reset}` : `${style.gray}${name}${style.reset}`;
      return `${x.id === state.selectedId ? "▸" : " "}${DOT[x.state] ?? " "} ${label}`;
    });
    const follow = state.autoFollow ? `${style.gray}${t("auto")}${style.reset}` : `${style.yellow}${t("manual")}${style.reset}`;
    lines.push(pad(`${chips.join("   ")}   ${style.dim}· ${t("switch_session")} · [a] ${style.reset}${follow}`));
  }

  if (s?.state === "working") {
    const secs = Math.max(0, Math.round((Date.now() - s.startedAt) / 1000));
    lines.push(pad(`${style.bgBlue} ${t("working_banner")} ${style.reset}  ${style.blue}${SPIN[spinFrame % SPIN.length]}${style.reset} ${s.lastTool ?? t("thinking")}  ${style.gray}· ${secs}s · ${s.toolCount ?? 0} ${t("tool_calls")}${style.reset}`));
  } else if (s?.state === "needs_you") {
    lines.push(pad(`${style.bgRed} ${t("needs_banner")} ${style.reset}  ${style.red}${s.reason ?? t("needs_fallback")}${style.reset}`));
  } else if (s) {
    lines.push(pad(`${style.gray}${t("idle_banner")}${style.reset}`));
  } else {
    lines.push(pad(""));
  }
  lines.push(rule);
  lines.push("");

  if (s && f) {
    if (f.tabs?.length) {
      const tabs = f.tabs.map((x) => (x.active ? `${style.bold}${style.yellow}[${x.t}]${style.reset}` : `${style.gray} ${x.t} ${style.reset}`));
      lines.push(pad(`  ${tabs.join(" ")}  ${style.dim}${t("switch_activity")}${style.reset}`));
      lines.push("");
    }
    for (const l of f.lines ?? []) lines.push(pad(`  ${styled(l)}`));
  } else if (s) {
    lines.push(pad(`  ${style.gray}${t("connecting")}${style.reset}`));
  }

  lines.push("");
  const other = lang() === "fr" ? "english" : "français";
  lines.push(pad(`${style.dim}${state.frame?.typing ? t("footer_typing") : t("footer", { lang: other })}${style.reset}`));
  process.stdout.write(clear + lines.join("\n") + "\n");
}

// ---------- input ----------
function onKey(key) {
  const typing = Boolean(state.frame?.typing);
  if (key === "\x03" || (key === "q" && !typing)) return quit();
  if (key === "\t") {
    const ids = state.sessions.map((x) => x.id);
    if (ids.length) {
      setSelected(ids[(ids.indexOf(state.selectedId) + 1) % ids.length]);
      state.autoFollow = false;
      render();
    }
    return;
  }
  if (key === "a" && !typing) { state.autoFollow = !state.autoFollow; updateSelection(); render(); return; }
  if (key === "L" && !typing) {
    // Language switch: local for this TUI, forwarded to the daemon so the
    // host frames (shared by every client) follow along.
    const next = lang() === "fr" ? "en" : "fr";
    setLang(next);
    if (DEMO) demoHost?.broadcastAll();
    else fetch(`${BASE}/api/lang`, {
      method: "POST",
      headers: { ...authHeaders(), "content-type": "application/json" },
      body: JSON.stringify({ lang: next }),
      signal: AbortSignal.timeout(900),
    }).catch(() => {});
    render();
    return;
  }
  const mapped = protocolKey(key);
  if (mapped) sendKey(mapped);
}

function quit() {
  if (DEMO) demoHost?.shutdown();
  streamReq?.destroy();
  process.stdout.write(showCursor + style.reset + "\n");
  setTimeout(() => process.exit(0), 180);
}

// ---------- demo: embedded host with simulated sessions ----------
async function makeDemoHost() {
  const { applyEvent } = await import("./state.mjs");
  const host = await import("./host.mjs");
  const TOOLS = ["Read", "Grep", "Edit", "Bash", "Write", "Read", "Edit"];
  // Explicit titles so the demo reads instantly; cwd stays the real project
  // so the embedded host finds a config and decks.
  const SESSIONS = [
    { id: "demo-api", title: "api-refactor", cwd: process.cwd(), offset: 0 },
    { id: "demo-front", title: "fix-login-bug", cwd: process.cwd(), offset: 10 },
    { id: "demo-infra", title: "docs-site", cwd: process.cwd(), offset: 20 },
  ];
  const TITLES = Object.fromEntries(SESSIONS.map((s) => [s.id, s.title]));
  const fakeRes = (cb) => ({ write: cb, end: () => {} });
  let unsub = null;
  return {
    // Drive the shared state machine with synthetic hook events; the caller
    // reads the resulting sessions via state.mjs snapshot().
    driveDemo() {
      for (const [i, { id, cwd, offset }] of SESSIONS.entries()) {
        const phase = (state.demoTick + offset) % 40;
        const ev = (name, extra = {}) => applyEvent({ session_id: id, hook_event_name: name, cwd, ...extra });
        if (phase === 0) ev("UserPromptSubmit");
        else if (phase < 28) ev(phase % 4 === 0 ? "PostToolUse" : "PreToolUse", { tool_name: TOOLS[Math.floor(phase / 4) % TOOLS.length] });
        // Only the lead session plays the needs_you beat: background sessions
        // going needs_you would let auto-follow steal the selection mid-demo.
        else if (phase === 28) i === 0 ? ev("Notification", { message: "Claude is waiting for your input" }) : ev("Stop");
        else if (phase === 35 && i === 0) ev("Stop");
      }
    },
    titles: TITLES,
    handleKey: (id, key) => host.handleKey(id, key),
    broadcastAll: () => host.broadcastAll(),
    watch(id, cb) {
      unsub?.();
      unsub = host.subscribe(id, fakeRes(cb));
    },
    shutdown: () => host.shutdownHost(),
  };
}

// ---------- main ----------
const DEMO_KEYS = new Map();
if (DEMO && process.env.WYW_DEMO_KEYS) {
  const named = { space: " ", enter: "\r", tab: "\t", up: "\x1b[A", down: "\x1b[B", left: "\x1b[D", right: "\x1b[C" };
  for (const pair of process.env.WYW_DEMO_KEYS.split(",")) {
    const [t, k] = pair.split(":");
    DEMO_KEYS.set(Number(t), [...(DEMO_KEYS.get(Number(t)) ?? []), named[k] ?? k]);
  }
}

let hadNeedsYou = false;

async function tick() {
  state.demoTick++;
  spinFrame++;
  state.sessions = await fetchSessions();
  updateSelection();
  // The SSE stream does not auto-reconnect (plain http.get): if it dropped —
  // daemon restarted, network hiccup — re-attach to the selected session.
  if (!DEMO && state.selectedId && streamedId !== state.selectedId) setSelected(state.selectedId);
  for (const k of DEMO_KEYS.get(state.demoTick) ?? []) onKey(k);

  const anyNeedsYou = state.sessions.some((x) => x.state === "needs_you");
  if (anyNeedsYou && !hadNeedsYou) { process.stdout.write("\x07"); focusClaude(); }
  if (!anyNeedsYou && hadNeedsYou) focusTui();
  hadNeedsYou = anyNeedsYou;
  render();
}

async function main() {
  if (DEMO) {
    demoHost = await makeDemoHost();
    const { snapshot } = await import("./state.mjs");
    demoHost.demoSessions = () => {
      demoHost.driveDemo();
      return snapshot().map((s) => ({ ...s, title: demoHost.titles[s.id] ?? null }));
    };
  }

  process.stdout.write(hideCursor);
  process.on("SIGINT", quit);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      for (const key of String(chunk).match(/\x1b\[[0-9;]*[A-Za-z]|\x1b.|[\s\S]/g) ?? []) onKey(key);
    });
  }

  await tick();
  setInterval(tick, 1000);
}

main();
