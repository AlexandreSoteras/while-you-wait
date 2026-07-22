// Session discovery bootstrap. Hooks are the live source of truth, but they
// only fire on activity: after a daemon restart, idle Claude sessions would
// stay invisible until their next prompt. This scans ~/.claude/projects for
// recently-modified transcripts and seeds those sessions as idle — hooks
// take over the moment they fire.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROJECTS_DIR = path.join(os.homedir(), ".claude", "projects");
const TAIL_BYTES = 524_288; // one giant tool-result entry must not starve the cwd search

export function discoverSessions(maxAgeMs = 30 * 60 * 1000) {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS_DIR); } catch { return out; }
  const now = Date.now();
  for (const d of dirs) {
    const dir = path.join(PROJECTS_DIR, d);
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const p = path.join(dir, f);
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (!st.isFile() || st.size === 0 || now - st.mtimeMs > maxAgeMs) continue;
      const cwd = lastCwd(p, st.size);
      if (!cwd) continue;
      out.push({ id: path.basename(f, ".jsonl"), cwd, transcriptPath: p, mtimeMs: st.mtimeMs });
    }
  }
  return out;
}

// The transcript records carry a top-level "cwd" field. Parse whole JSONL
// entries (newest first) — a raw-text regex would match fake "cwd" strings
// embedded in tool outputs and code snippets inside the conversation.
function lastCwd(file, size) {
  try {
    const fd = fs.openSync(file, "r");
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line.startsWith("{")) continue; // partial first line of the tail, etc.
      try {
        const o = JSON.parse(line);
        if (typeof o.cwd === "string" && o.cwd) return o.cwd;
      } catch { /* torn or foreign line */ }
    }
    return null;
  } catch {
    return null;
  }
}
