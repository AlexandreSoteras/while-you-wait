// Shared secret between the daemon and its local clients (TUI, hooks, CLI).
// The daemon is bound to 127.0.0.1, but localhost is reachable by every
// local process — the token keeps other processes from spoofing events or
// reading session state. Stored user-only in ~/.wyw/daemon-token.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const FILE = process.env.WYW_TOKEN_FILE || path.join(os.homedir(), ".wyw", "daemon-token");

// Daemon side: read the token, creating it on first run. Two daemons can
// race here (several hooks firing at once each spawn one; the losers exit
// on EADDRINUSE): write exclusively and adopt the winner's token on loss,
// so the file always matches whichever daemon ends up owning the port.
export function ensureToken() {
  const existing = readToken();
  if (existing) return existing;
  const token = crypto.randomBytes(16).toString("hex");
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  try {
    fs.writeFileSync(FILE, token, { mode: 0o600, flag: "wx" });
    return token;
  } catch {
    return readToken() ?? token;
  }
}

// Client side: null until the daemon has run once.
export function readToken() {
  try {
    const t = fs.readFileSync(FILE, "utf8").trim();
    return t || null;
  } catch {
    return null;
  }
}
