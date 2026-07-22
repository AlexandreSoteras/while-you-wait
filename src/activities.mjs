// The activity system. An "activity" is what the TUI shows while Claude
// works. Activities come from the project's committed .claude/wyw.json:
//
//   { "type": "quiz",   "deck": ".claude/decks/onboarding.md" }
//   { "type": "info",   "title": "...", "body": "..." }
//   { "type": "game",   "game": "snake" }
//   { "type": "custom", "command": "node scripts/my-activity.mjs" }
//
// `custom` is the extension point: any executable that prints JSON on
// stdout. Output shapes supported by the built-in renderers:
//   { "title": "...", "cards": [{ "question": "...", "answer": "..." }] }  -> quiz UI
//   { "title": "...", "body": "..." }                                     -> info UI
//
// SECURITY: the config is committed to the repo, so a command in it must
// NEVER run just because you pulled a branch. Custom commands require a
// one-time per-user, per-project approval, stored in ~/.wyw/trust.json.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { normalizeCard } from "./deck.mjs";
import { killTree } from "./session-activity.mjs";
import * as snake from "./games/snake.mjs";

const GAMES = { snake };
const trustFile = () => process.env.WYW_TRUST_FILE || path.join(os.homedir(), ".wyw", "trust.json");

// ---------- build the activity list for one session ----------
export function buildActivities(config, decks) {
  const out = [];
  for (const a of config?.activities ?? []) {
    if (!a || typeof a !== "object") continue; // `null` is valid JSON — never trust the config's shape
    if (a.type === "quiz" && a.deck) {
      const deck = decks?.[a.deck];
      if (deck && deck.cards?.length) {
        out.push({ kind: "quiz", title: deck.title, deck, cardIndex: 0, revealed: false, picked: null, known: 0, again: 0 });
      } else {
        out.push({ kind: "info", title: "Quiz unavailable", body: deck?.error ?? `Deck not found: ${a.deck}` });
      }
    } else if (a.type === "info") {
      // `pages` (array of strings) paginates one card — several topics in a
      // single tab, flipped with [space]/[p] — while `body` stays the
      // simple single-page form.
      const pages = infoPages(a.pages);
      if (pages) out.push({ kind: "info", title: a.title ?? "Info", pages, page: 0 });
      else out.push({ kind: "info", title: a.title ?? "Info", body: a.body ?? "" });
    } else if (a.type === "game") {
      const factory = GAMES[a.game];
      if (factory) out.push({ kind: "game", title: a.game, game: factory.create() });
      else out.push({ kind: "info", title: "Unknown game", body: `No built-in game named "${a.game}". Available: ${Object.keys(GAMES).join(", ")}` });
    } else if (a.type === "custom" && a.command) {
      out.push({
        kind: "custom",
        session: a.mode === "session", // long-running interactive process (protocol v1)
        title: a.title ?? a.command,
        command: a.command,
        status: "untrusted",
        resolved: null,
        proc: null,
        frame: null,
        error: null,
      });
    }
  }
  return out;
}

// Validate a config-provided pages array: keep non-empty strings, or null
// if nothing usable remains (callers then fall back to `body`).
function infoPages(pages) {
  if (!Array.isArray(pages)) return null;
  const clean = pages.filter((p) => typeof p === "string" && p.trim());
  return clean.length ? clean : null;
}

// ---------- trust store for custom commands ----------
// Approval is bound to (project, command string, AND the content of the
// script the command points at): a `git pull` that rewrites an approved
// script silently revokes its trust and re-prompts.
function loadTrust() {
  try {
    return JSON.parse(fs.readFileSync(trustFile(), "utf8"));
  } catch {
    return {};
  }
}

export function trustKey(cwd, command) {
  return crypto.createHash("sha256").update(`${cwd}\n${command}`).digest("hex").slice(0, 32);
}

// Best-effort: the first command token that resolves to a file inside the
// project is treated as "the script" whose content the approval covers.
// Same containment rules as resolveProjectFile: realpath both sides and
// compare case-insensitively on win32, so a case-mismatched cwd (common on
// Windows) can't silently disable the content binding.
function scriptTarget(cwd, command) {
  let root;
  try { root = fs.realpathSync(cwd) + path.sep; } catch { return null; }
  const cmp = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  for (const raw of String(command).split(/\s+/).slice(0, 5)) {
    const token = raw.replace(/^["']|["']$/g, "");
    if (!token || token.startsWith("-")) continue;
    try {
      const abs = fs.realpathSync(path.resolve(cwd, token));
      if (cmp(abs).startsWith(cmp(root)) && fs.statSync(abs).isFile()) return abs;
    } catch {}
  }
  return null;
}

function fileDigest(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 32);
}

export function isTrusted(cwd, command) {
  const rec = loadTrust()[trustKey(cwd, command)];
  if (!rec?.ok) return false;
  if (!rec.file) return true; // command has no resolvable script file (e.g. a bare binary)
  try { return fileDigest(rec.file) === rec.hash; } catch { return false; }
}

export function trust(cwd, command) {
  const data = loadTrust();
  const target = scriptTarget(cwd, command);
  data[trustKey(cwd, command)] = { ok: true, file: target, hash: target ? fileDigest(target) : null };
  fs.mkdirSync(path.dirname(trustFile()), { recursive: true });
  fs.writeFileSync(trustFile(), JSON.stringify(data, null, 2));
}

// ---------- run a trusted custom command and adapt its output ----------
export function resolveCustom(activity, cwd) {
  return new Promise((resolve) => {
    // 60s: custom activities may call slow things (LLM APIs, network).
    // On timeout, kill the whole tree — exec's own timeout would only kill
    // the shell wrapper and orphan the real command (an LLM call, billed).
    const child = spawn(activity.command, { cwd, shell: true, windowsHide: true, detached: process.platform !== "win32" });
    let stdout = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, 60_000);
    child.stdout.on("data", (d) => { if (stdout.length < 1_000_000) stdout += d; });
    child.stderr.resume(); // drain — a full pipe would deadlock the child
    child.on("error", (err) => { clearTimeout(timer); finish(String(err?.message ?? err)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      finish(timedOut ? "Command timed out after 60s" : code !== 0 ? `Command failed (exit ${code})` : null);
    });
    let done = false;
    function finish(errMsg) {
      if (done) return;
      done = true;
      if (errMsg) {
        activity.status = "error";
        activity.error = errMsg;
        return resolve(activity);
      }
      try {
        const data = JSON.parse(stdout);
        const cards = (data.cards ?? []).map(normalizeCard).filter(Boolean);
        if (cards.length) {
          activity.resolved = {
            kind: "quiz",
            title: data.title ?? activity.title,
            deck: { title: data.title ?? activity.title, cards },
            cardIndex: 0, revealed: false, picked: null, known: 0, again: 0,
          };
        } else {
          const pages = infoPages(data.pages);
          activity.resolved = pages
            ? { kind: "info", title: data.title ?? activity.title, pages, page: 0 }
            : { kind: "info", title: data.title ?? activity.title, body: data.body ?? JSON.stringify(data, null, 2) };
        }
        activity.status = "ready";
      } catch {
        activity.status = "error";
        activity.error = "Command output is not valid JSON";
      }
      resolve(activity);
    }
  });
}
