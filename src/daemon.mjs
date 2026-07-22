// The wyw daemon: a tiny zero-dependency HTTP server bound to localhost.
// It is also the ACTIVITY HOST (src/host.mjs): activities run here, and the
// TUI and the web page are thin frame-rendering clients.
// - receives lifecycle events from Claude Code hooks   (POST /api/event)
// - exposes session state + display labels             (GET  /api/state)
// - streams activity frames                            (GET  /api/activity/stream, SSE)
// - receives activity keys                             (POST /api/activity/key)
// - serves the web client                              (GET  /  — token arrives via URL fragment)
//
// Spawned lazily by hooks/scripts/emit.mjs, or manually via `wyw start`.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { applyEvent, snapshot, seedSession, updateSeed, eventLog } from "./state.mjs";
import { discoverSessions } from "./discovery.mjs";
import { sessionTitle } from "./titles.mjs";
import { sessionLabels } from "./labels.mjs";
import { ensureToken } from "./token.mjs";
import { lang, setLang } from "./i18n.mjs";
import { subscribe, handleKey, shutdownHost, broadcastAll } from "./host.mjs";

const PORT = Number(process.env.WYW_PORT ?? 4599);
const HOST = "127.0.0.1";
const TOKEN = ensureToken();
const WEB_PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "index.html");

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    // The web page itself is served without the token (it contains none);
    // the page reads the token from its URL fragment and uses it for /api.
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(WEB_PAGE));
    }
    // localhost is reachable by every local process: require the shared
    // token everywhere else. EventSource can't set headers → query fallback.
    const token = req.headers["x-wyw-token"] ?? url.searchParams.get("token");
    if (!tokenOk(token)) {
      return json(res, 401, { error: "missing or invalid token" });
    }
    if (req.method === "POST" && url.pathname === "/api/event") {
      return handleEvent(req, res);
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const sessions = snapshot().map((s) => ({ ...s, title: sessionTitle(s.transcriptPath) }));
      const labels = sessionLabels(sessions);
      return json(res, 200, {
        sessions: sessions.map((s) => ({ ...s, label: labels.get(s.id) })),
        lang: lang(), // clients render their own chrome in the daemon's language
        // ?debug=1 appends the recent raw hook events — the tool for
        // diagnosing "why is this session shown in that state?"
        ...(url.searchParams.get("debug") === "1" ? { events: eventLog() } : {}),
      });
    }
    if (req.method === "POST" && url.pathname === "/api/lang") {
      return readBody(req, res, (body) => {
        setLang(body.lang);
        broadcastAll(); // frames re-render in the new language immediately
        json(res, 200, { ok: true, lang: lang() });
      });
    }
    if (req.method === "GET" && url.pathname === "/api/activity/stream") {
      const id = url.searchParams.get("session");
      if (!id) return json(res, 400, { error: "session required" });
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      const unsubscribe = subscribe(id, res);
      req.on("close", unsubscribe);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/activity/key") {
      return readBody(req, res, (body) => {
        handleKey(body.session, String(body.key ?? ""));
        json(res, 200, { ok: true });
      });
    }
    json(res, 404, { error: "not found" });
  } catch (err) {
    json(res, 500, { error: String(err?.message ?? err) });
  }
});

server.on("error", (err) => {
  // Another daemon already owns the port: nothing to do, exit quietly.
  if (err.code === "EADDRINUSE") process.exit(0);
  console.error("[wyw]", err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[wyw] daemon listening on http://${HOST}:${PORT}`);
});

function readBody(req, res, cb) {
  let body = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 1_000_000) req.destroy();
  });
  req.on("end", () => {
    try {
      cb(JSON.parse(body));
    } catch {
      json(res, 400, { error: "invalid JSON" });
    }
  });
}

function handleEvent(req, res) {
  readBody(req, res, (payload) => {
    applyEvent(payload);
    json(res, 200, { ok: true });
  });
}

// Constant-time comparison — a localhost attacker must not be able to
// recover the token byte-by-byte from response timing.
function tokenOk(token) {
  if (typeof token !== "string") return false;
  const a = Buffer.from(token), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

process.on("exit", shutdownHost);
process.on("SIGTERM", () => { shutdownHost(); process.exit(0); });
process.on("SIGINT", () => { shutdownHost(); process.exit(0); }); // Ctrl+C on a foreground `wyw start`

// Bootstrap + freshness: seed recently-active sessions from their
// transcripts (idle Claude sessions stay visible across daemon restarts),
// and for hook-less sessions infer working/idle from transcript mtime.
const runDiscovery = () => {
  for (const d of discoverSessions()) {
    seedSession(d);
    updateSeed(d.id, d.mtimeMs);
  }
};
runDiscovery();
setInterval(runDiscovery, 10_000);

function json(res, status, data) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}
