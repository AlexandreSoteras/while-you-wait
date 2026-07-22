// Session title resolution. Claude Code appends title records to the
// session transcript (.jsonl):
//   { "type": "ai-title",     "aiTitle": "..." }      auto-generated topic
//   { "type": "custom-title", "customTitle": "..." }  user's /rename
//
// The transcript is append-only and can grow to several MB, so we read it
// incrementally: remember the byte offset per file and only parse what was
// appended since the last call. A custom title always wins over an AI one.

import fs from "node:fs";

const MAX_CHUNK = 8_000_000;
const MAX_CACHE = 200;
const cache = new Map(); // path -> { offset, leftover, custom, ai }

export function sessionTitle(transcriptPath) {
  if (!transcriptPath) return null;
  // LRU bound: evict the oldest entries. (A full clear would force a
  // re-read of every transcript from byte 0 on the very next tick.)
  if (cache.size > MAX_CACHE) {
    for (const key of [...cache.keys()].slice(0, cache.size - MAX_CACHE)) cache.delete(key);
  }
  let entry = cache.get(transcriptPath) ?? { offset: 0, leftover: "", custom: null, ai: null };
  cache.delete(transcriptPath); // re-inserted below: keeps Map order ≈ recency
  try {
    const stat = fs.statSync(transcriptPath);
    if (stat.size < entry.offset) entry = { offset: 0, leftover: "", custom: null, ai: null }; // truncated/rotated
    if (stat.size > entry.offset) {
      const fd = fs.openSync(transcriptPath, "r");
      const buf = Buffer.alloc(Math.min(stat.size - entry.offset, MAX_CHUNK));
      const read = fs.readSync(fd, buf, 0, buf.length, entry.offset);
      fs.closeSync(fd);
      entry.offset += read;
      const lines = (entry.leftover + buf.toString("utf8", 0, read)).split("\n");
      entry.leftover = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.includes('"custom-title"') && !line.includes('"ai-title"')) continue;
        try {
          const o = JSON.parse(line);
          if (o.type === "custom-title") entry.custom = o.customTitle || null;
          else if (o.type === "ai-title" && o.aiTitle) entry.ai = o.aiTitle;
        } catch { /* partial or foreign line — skip */ }
      }
    }
  } catch {
    // File unreadable (locked, gone): fall through to last known title.
  }
  cache.set(transcriptPath, entry);
  return entry.custom ?? entry.ai ?? null;
}

export function resetTitleCache() {
  cache.clear();
}
