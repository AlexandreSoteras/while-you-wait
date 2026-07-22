// Launch an isolated wyw demo daemon: dedicated port, fake home (empty
// discovery + fresh trust store), then seed a fake working session.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const FAKEHOME = path.join(TOOLS, "fakehome"); // gitignored
const TOKEN_FILE = path.join(FAKEHOME, ".wyw", "daemon-token");
const REPO = path.join(TOOLS, "..");
const PORT = 4777;

fs.mkdirSync(FAKEHOME, { recursive: true });
const child = spawn(process.execPath, [path.join(REPO, "src", "daemon.mjs")], {
  detached: true,
  stdio: "ignore",
  windowsHide: true,
  cwd: REPO,
  env: { ...process.env, WYW_PORT: String(PORT), USERPROFILE: FAKEHOME, HOME: FAKEHOME, WYW_TOKEN_FILE: TOKEN_FILE, WYW_LANG: "en" },
});
child.unref();
await new Promise((r) => setTimeout(r, 1500));

const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
const post = (body) =>
  fetch(`http://127.0.0.1:${PORT}/api/event`, {
    method: "POST",
    headers: { "x-wyw-token": token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

await post({ session_id: "demo", hook_event_name: "UserPromptSubmit", cwd: REPO });
await post({ session_id: "demo", hook_event_name: "PreToolUse", tool_name: "Read", cwd: REPO });

const state = await (await fetch(`http://127.0.0.1:${PORT}/api/state`, { headers: { "x-wyw-token": token } })).json();
console.log("sessions:", state.sessions.map((s) => `${s.id}:${s.state}`).join(", "));
console.log(`URL: http://127.0.0.1:${PORT}/#${token}`);
