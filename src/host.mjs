// The activity HOST. Lives inside the daemon: runs every activity
// (built-ins directly, external processes via the session protocol) and
// renders them as styled frames. The TUI and the web page are thin clients
// of this module — they display frames and send named keys back.
//
// A frame is { tabs, lines, typing, paused, game, bell } where tabs/lines
// are arrays of strings or { t, style } (style: bold|dim|green|red|yellow|
// blue|gray). One activity instance per session, mirrored to every client.

import fs from "node:fs";
import path from "node:path";
import { buildActivities, isTrusted, trust, resolveCustom } from "./activities.mjs";
import { startSessionActivity, stopSessionActivity } from "./session-activity.mjs";
import { loadConfig, resolveProjectFile } from "./config.mjs";
import { parseDeck } from "./deck.mjs";
import { snapshot } from "./state.mjs";
import { sessionTitle } from "./titles.mjs";
import { t, lang } from "./i18n.mjs";

const GAME_TICK_MS = 110;
const panes = new Map(); // session id -> pane

function sessions() {
  return snapshot().map((s) => ({ ...s, title: sessionTitle(s.transcriptPath) }));
}

function paneFor(id) {
  if (!panes.has(id)) {
    panes.set(id, { activities: [], index: 0, loaded: false, pauseDismissed: false, missingTicks: 0, subscribers: new Set() });
  }
  return panes.get(id);
}

function configMtime(cwd) {
  try {
    return fs.statSync(path.join(cwd ?? "", ".claude", "wyw.json")).mtimeMs;
  } catch {
    return 0; // absent counts as a distinct state
  }
}

function loadActivities(session) {
  const pane = paneFor(session.id);
  // Rebuild when the session's cwd is corrected (hook event fixing a
  // transcript-guessed value) OR when .claude/wyw.json changed on disk —
  // created, edited, or deleted. No manual R needed for config edits.
  // Default-source panes also rebuild on language switch (their welcome
  // card is t()-rendered at build time); real-config panes must NOT — that
  // would kill running session activities and reset the tab index.
  const mtime = configMtime(session.cwd);
  if (pane.loaded && pane.loadedCwd === session.cwd && pane.configMtime === mtime
      && (pane.defaultLang == null || pane.defaultLang === lang())) return pane;
  for (const a of pane.activities) if (a.session) stopSessionActivity(a);
  pane.index = 0;
  pane.loaded = true;
  pane.loadedCwd = session.cwd;
  pane.configMtime = mtime;
  const { config, source } = loadConfig(session.cwd);
  pane.defaultLang = source === "default" ? lang() : null;
  const decks = {};
  for (const a of config?.activities ?? []) {
    if (a.type !== "quiz" || !a.deck) continue;
    const file = resolveProjectFile(session.cwd, a.deck);
    if (!file) { decks[a.deck] = { error: "deck path escapes the project directory" }; continue; }
    try { decks[a.deck] = parseDeck(fs.readFileSync(file, "utf8")); } catch { decks[a.deck] = { error: `deck not found: ${a.deck}` }; }
  }
  pane.activities = buildActivities(config, decks);
  return pane;
}

const current = (pane) => {
  if (pane.index >= pane.activities.length) pane.index = 0;
  return pane.activities[pane.index] ?? null;
};
const resolved = (a) => (a?.kind === "custom" && a.resolved ? a.resolved : a);
const isPaused = (session, pane) => session?.state === "needs_you" && !pane.pauseDismissed;

// ---------- rendering (styled lines, no ANSI — clients translate) ----------
function wrap(text, width = 72) {
  const out = [];
  for (const raw of String(text).split("\n")) {
    let line = "";
    for (const word of raw.split(/\s+/)) {
      if (line && line.length + word.length + 1 > width) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}
const L = (t, style) => (style ? { t, style } : t);

function renderTabs(pane) {
  if (!pane.activities.length) return [];
  return pane.activities.map((a, i) => ({
    t: a.kind === "custom" && a.resolved ? a.resolved.title : a.title,
    style: i === pane.index ? "yellow" : "gray",
    active: i === pane.index,
  }));
}

function renderBody(session, pane) {
  const activity = current(pane);
  const paused = isPaused(session, pane);
  const lines = [];
  const a = resolved(activity);

  if (!a) {
    lines.push(L(t("no_activities"), "dim"));
    return lines;
  }

  if (activity.kind === "custom" && activity.status === "untrusted") {
    lines.push(L(t("trust_header"), "bold"));
    lines.push(L(activity.command, "yellow"));
    lines.push("");
    for (const l of wrap(t("trust_warning"))) lines.push(L(l, "dim"));
    lines.push("");
    lines.push(L(t("trust_keys"), "dim"));
    return lines;
  }
  if (activity.kind === "custom" && activity.status === "loading") {
    lines.push(L(t("running", { cmd: activity.command }), "dim"));
    return lines;
  }
  if (activity.kind === "custom" && activity.status === "error") {
    for (const l of wrap(t("custom_failed", { err: activity.error }))) lines.push(L(l, "red"));
    if (activity.session) lines.push(L(t("restart_key"), "dim"));
    return lines;
  }
  if (activity.kind === "custom" && activity.session && activity.status === "running") {
    for (const fl of activity.frame ?? []) lines.push(fl);
  } else if (a.kind === "quiz") {
    const card = a.deck.cards[a.cardIndex % a.deck.cards.length];
    const num = (a.cardIndex % a.deck.cards.length) + 1;
    lines.push(L(t("card_progress", { n: num, total: a.deck.cards.length, known: a.known, again: a.again }), "dim"));
    lines.push("");
    for (const l of wrap(card.question)) lines.push(L(l, "bold"));
    lines.push("");
    if (card.choices) {
      card.choices.forEach((choice, i) => {
        let style = null, mark = " ";
        if (a.revealed) {
          if (i === card.answerIndex) { style = "green"; mark = "✓"; }
          else if (i === a.picked) { style = "red"; mark = "✗"; }
          else style = "gray";
        }
        for (const l of wrap(`${mark} ${i + 1}. ${choice}`, 70)) lines.push(L(l, style));
      });
      lines.push("");
      lines.push(a.revealed
        ? L(t(a.picked === card.answerIndex ? "mc_correct" : "mc_wrong"), a.picked === card.answerIndex ? "green" : "red")
        : L(t("mc_answer", { n: card.choices.length }), "dim"));
    } else if (a.revealed) {
      for (const l of wrap(card.answer)) lines.push(L(l, "green"));
      lines.push("");
      lines.push(L(t("knew_again"), "dim"));
    } else {
      lines.push(L("· · ·", "dim"));
      lines.push("");
      lines.push(L(t("show_answer"), "dim"));
    }
  } else if (a.kind === "info") {
    const pages = a.pages ?? [a.body ?? ""];
    const page = Math.min(a.page ?? 0, pages.length - 1);
    lines.push(L(a.title, "bold"));
    lines.push("");
    for (const l of wrap(pages[page])) lines.push(l);
    if (pages.length > 1) {
      lines.push("");
      lines.push(L(t("page_nav", { n: page + 1, total: pages.length }), "dim"));
    }
  } else if (a.kind === "game") {
    for (const l of a.game.render()) lines.push(l);
  }

  if (paused) {
    lines.push("");
    lines.push(L(t("paused_banner"), "red"));
  }
  return lines;
}

export function frameFor(sessionId) {
  const session = sessions().find((s) => s.id === sessionId);
  if (!session) return { tabs: [], lines: [L(t("session_not_found"), "dim")], typing: false, paused: false };
  const pane = loadActivities(session);
  autoLaunch(session, pane);
  const activity = current(pane);
  const bell = Boolean(activity?.bellPending);
  if (activity) activity.bellPending = false; // one frame carries it, then it's spent
  return {
    tabs: renderTabs(pane),
    lines: renderBody(session, pane),
    typing: Boolean(activity?.session && activity.status === "running" && !isPaused(session, pane)),
    paused: isPaused(session, pane),
    game: resolved(activity)?.kind === "game",
    bell,
  };
}

// ---------- lifecycle ----------
function broadcast(sessionId) {
  const pane = panes.get(sessionId);
  if (!pane?.subscribers.size) return;
  const payload = `data: ${JSON.stringify(frameFor(sessionId))}\n\n`;
  for (const res of pane.subscribers) {
    try { res.write(payload); } catch { pane.subscribers.delete(res); }
  }
}

// Re-render every pane for its subscribers — used after a language switch.
export function broadcastAll() {
  for (const sid of panes.keys()) broadcast(sid);
}

export function subscribe(sessionId, res) {
  const pane = paneFor(sessionId);
  pane.subscribers.add(res);
  try { res.write(`data: ${JSON.stringify(frameFor(sessionId))}\n\n`); } catch {}
  return () => pane.subscribers.delete(res);
}

function launchCustom(activity, session) {
  // The single execution gate. Every caller (trust key, autoLaunch, error
  // restart, reload) funnels here, so a script rewritten since its approval
  // can never run — it drops back to the untrusted prompt instead.
  if (!isTrusted(session.cwd, activity.command)) {
    activity.status = "untrusted";
    activity.proc = null;
    return;
  }
  if (activity.session) {
    stopSessionActivity(activity);
    startSessionActivity(activity, session.cwd, session, () => broadcast(session.id));
  } else {
    activity.status = "loading";
    resolveCustom(activity, session.cwd).then(() => broadcast(session.id));
  }
}

function autoLaunch(session, pane) {
  const activity = current(pane);
  if (activity?.kind === "custom" && activity.status === "untrusted" && isTrusted(session.cwd, activity.command)) {
    launchCustom(activity, session);
  }
}

// ---------- input ----------
export function handleKey(sessionId, key) {
  const session = sessions().find((s) => s.id === sessionId);
  if (!session) return;
  const pane = loadActivities(session);
  const activity = current(pane);
  const a = resolved(activity);
  const typing = Boolean(activity?.session && activity.status === "running");

  const prev = key === "-" || (!typing && (key === "[" || key === ","));
  const next = key === "+" || (!typing && (key === "]" || key === ";"));
  const arrows = ["up", "down", "left", "right"].includes(key);
  const ownsArrows = a?.kind === "game" || typing;
  if ((prev || next || (!ownsArrows && arrows && (key === "left" || key === "right"))) && pane.activities.length) {
    const dir = next || key === "right" ? 1 : -1;
    const leaving = current(pane);
    pane.index = (pane.index + dir + pane.activities.length) % pane.activities.length;
    autoLaunch(session, pane);
    // Protocol v1: tell session activities when their tab loses/gains focus,
    // so they can stop timers or polling while nobody is looking.
    const entering = current(pane);
    if (leaving !== entering) {
      if (leaving?.session && leaving.proc?.alive) leaving.proc.send({ event: "hidden" });
      if (entering?.session && entering.proc?.alive) entering.proc.send({ event: "visible" });
    }
    return broadcast(sessionId);
  }

  if (key === "R" && !typing) {
    for (const act of pane.activities) if (act.session) stopSessionActivity(act);
    pane.activities = [];
    pane.index = 0;
    pane.loaded = false;
    loadActivities(session);
    autoLaunch(session, pane);
    return broadcast(sessionId);
  }

  if (!activity) return;

  if (activity.kind === "custom" && activity.status === "untrusted") {
    if (key === "y") { trust(session.cwd, activity.command); launchCustom(activity, session); }
    if (key === "s") pane.index = (pane.index + 1) % pane.activities.length;
    return broadcast(sessionId);
  }

  if (isPaused(session, pane)) {
    if (key === "enter" && process.env.WYW_STRICT_PAUSE !== "on") { pane.pauseDismissed = true; broadcast(sessionId); }
    return;
  }

  if (activity.kind === "custom" && activity.session) {
    if (activity.status === "error" && key === "r") { launchCustom(activity, session); return broadcast(sessionId); }
    if (activity.status === "running") activity.proc?.send({ event: "key", key });
    return;
  }

  if (a.kind === "quiz") {
    const card = a.deck.cards[a.cardIndex % a.deck.cards.length];
    if (card.choices) {
      if (!a.revealed) {
        const n = Number(key);
        if (n >= 1 && n <= card.choices.length) {
          a.picked = n - 1;
          a.revealed = true;
          if (a.picked === card.answerIndex) a.known++; else a.again++;
        }
      } else if (key === "space" || key === "enter") {
        a.revealed = false; a.picked = null; a.cardIndex++;
      }
      return broadcast(sessionId);
    }
    if ((key === "space" || key === "enter") && !a.revealed) { a.revealed = true; return broadcast(sessionId); }
    if (a.revealed && (key === "1" || key === "2")) {
      if (key === "1") a.known++; else a.again++;
      a.cardIndex++;
      a.revealed = false;
      return broadcast(sessionId);
    }
  } else if (a.kind === "info" && a.pages?.length > 1) {
    if (key === "space" || key === "enter" || key === "n") a.page = ((a.page ?? 0) + 1) % a.pages.length;
    else if (key === "p") a.page = ((a.page ?? 0) - 1 + a.pages.length) % a.pages.length;
    else return;
    broadcast(sessionId);
  } else if (a.kind === "game") {
    a.game.onKey(key); // games receive the same named keys as protocol activities
    broadcast(sessionId);
  }
}

// ---------- background loops ----------
setInterval(() => {
  const live = sessions();
  for (const [sid, pane] of panes) {
    const owner = live.find((s) => s.id === sid);
    if (!owner) {
      pane.missingTicks++;
      if (pane.missingTicks > 5) {
        for (const a of pane.activities) if (a.session) stopSessionActivity(a);
        for (const res of pane.subscribers) { try { res.end(); } catch {} }
        panes.delete(sid);
      }
      continue;
    }
    pane.missingTicks = 0;
    if (owner.state !== "needs_you" && pane.pauseDismissed) { pane.pauseDismissed = false; broadcast(sid); }
    for (const a of pane.activities) {
      if (!a.session || !a.proc?.alive) continue;
      const shouldPause = owner.state === "needs_you" && !pane.pauseDismissed;
      if (a.proc.lastPaused !== shouldPause) {
        a.proc.send({ event: shouldPause ? "pause" : "resume" });
        a.proc.lastPaused = shouldPause;
      }
      if (a.proc.lastState !== owner.state) {
        a.proc.send({ event: "state", session: { id: owner.id, cwd: owner.cwd, state: owner.state, title: owner.title ?? null, transcript_path: owner.transcriptPath ?? null } });
        a.proc.lastState = owner.state;
      }
    }
    if (owner.state === "needs_you" && !pane.pauseDismissed) broadcast(sid); // keep paused banner fresh
  }
}, 1000);

// Games tick fast while someone is watching and Claude doesn't need you.
setInterval(() => {
  const live = sessions();
  for (const [sid, pane] of panes) {
    if (!pane.subscribers.size) continue;
    const owner = live.find((s) => s.id === sid);
    if (!owner || isPaused(owner, pane)) continue;
    const a = resolved(current(pane));
    if (a?.kind === "game") { a.game.tick(); broadcast(sid); }
  }
}, GAME_TICK_MS);

export function shutdownHost() {
  // Synchronous kill: at process exit, timers would never fire.
  for (const pane of panes.values()) {
    for (const a of pane.activities) if (a.session) stopSessionActivity(a, 0);
  }
}
