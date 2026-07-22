#!/usr/bin/env node
// Hook entry point. Reads the Claude Code hook payload on stdin, forwards it
// to the wyw daemon, and lazily spawns the daemon if it is not running yet.
// Must never block Claude Code: short timeouts, always exit 0.

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readToken } from "../../src/token.mjs";

const PORT = Number(process.env.WYW_PORT ?? 4599);
const EVENT_URL = `http://127.0.0.1:${PORT}/api/event`;

main().finally(() => process.exit(0));

async function main() {
  const raw = await readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }

  if (await post(payload) !== "unreachable") return;

  // Nothing listening on the port: spawn the daemon detached, give it a
  // moment, retry once. Any HTTP response — even an error — means a daemon
  // (or something else) already owns the port; spawning another would just
  // churn processes on every hook event.
  spawnDaemon();
  await sleep(800);
  await post(payload);
}

// "ok" | "rejected" (daemon answered with an error) | "unreachable"
async function post(body) {
  try {
    const res = await fetch(EVENT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-wyw-token": readToken() ?? "" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1500),
    });
    return res.ok ? "ok" : "rejected";
  } catch {
    return "unreachable";
  }
}

function spawnDaemon() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const daemonPath = path.join(here, "..", "..", "src", "daemon.mjs");
  const child = spawn(process.execPath, [daemonPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, WYW_PORT: String(PORT) },
  });
  child.on("error", () => {}); // async spawn failure must never crash a hook
  child.unref();
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
    // Safety net: a hook payload is small, never wait longer than 2s for EOF.
    setTimeout(() => resolve(data), 2000).unref();
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
