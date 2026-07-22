#!/usr/bin/env node
// while-you-wait CLI.
//
//   wyw tui      open the activity TUI (run it in a split next to Claude)
//   wyw web      open the web client in the browser (token in the URL fragment)
//   wyw start    run the daemon in the foreground (normally spawned
//                automatically by the Claude Code hooks)
//   wyw status   print current sessions as JSON
//   wyw init     generate .claude/wyw.json + an example deck in the cwd
//   wyw help     this message

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readToken } from "../src/token.mjs";

const PORT = Number(process.env.WYW_PORT ?? 4599);
const API_URL = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const command = process.argv[2] ?? "help";

switch (command) {
  case "tui":
    await import(pathToFileURL(path.join(ROOT, "src", "tui.mjs")).href);
    break;
  case "start":
    await import(pathToFileURL(path.join(ROOT, "src", "daemon.mjs")).href);
    break;
  case "status": {
    try {
      const res = await fetch(`${API_URL}/api/state`, { headers: { "x-wyw-token": readToken() ?? "" }, signal: AbortSignal.timeout(2000) });
      console.log(JSON.stringify(await res.json(), null, 2));
    } catch {
      console.log("Daemon is not running. It starts automatically with your next Claude Code prompt, or run `wyw start`.");
    }
    break;
  }
  case "web": {
    // Ensure a daemon is up, then open the web client with the token in the
    // URL fragment (fragments never reach server logs).
    try {
      await fetch(`${API_URL}/api/state`, { headers: { "x-wyw-token": readToken() ?? "" }, signal: AbortSignal.timeout(800) });
    } catch {
      const { spawn } = await import("node:child_process");
      const child = spawn(process.execPath, [path.join(ROOT, "src", "daemon.mjs")], { detached: true, stdio: "ignore", windowsHide: true });
      child.on("error", () => {});
      child.unref();
      // First run: the daemon creates the token file — wait for it, or the
      // browser would open with an empty fragment and a "missing token" page.
      for (let i = 0; i < 15 && !readToken(); i++) await new Promise((r) => setTimeout(r, 200));
    }
    const url = `${API_URL}/#${readToken() ?? ""}`;
    const { spawn } = await import("node:child_process");
    const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    const opener = spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" });
    opener.on("error", () => {}); // no xdg-open? the printed URL below is the fallback
    opener.unref();
    console.log(`Web client: ${url}`);
    break;
  }
  case "init":
    init(process.cwd());
    break;
  default:
    console.log(`while-you-wait — activities for the moments your coding agent is thinking

Usage: wyw <command>

  tui      open the activity TUI (add --demo to try it without Claude,
           --auto-focus for tmux focus switching, --strict-pause for a
           hard pause)
  web      open the web client in your browser (same activities, same host)
  start    run the daemon in the foreground (hooks normally spawn it)
  status   print current sessions as JSON
  init     generate .claude/wyw.json + an example deck here
`);
}

function init(cwd) {
  const configPath = path.join(cwd, ".claude", "wyw.json");
  const deckPath = path.join(cwd, ".claude", "decks", "onboarding.md");
  if (fs.existsSync(configPath)) {
    console.error(`Refusing to overwrite existing ${configPath}`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(deckPath), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "examples", "wyw.json"), ensureDir(configPath));
  fs.copyFileSync(path.join(ROOT, "examples", "decks", "onboarding.md"), deckPath);
  console.log(`Created ${configPath}`);
  console.log(`Created ${deckPath}`);
  console.log("Commit both files to share them with your team.");
}

function ensureDir(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}
