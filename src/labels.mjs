// Display labels for session chips, shared by every client: the TUI uses it
// directly, and the daemon serves the result in /api/state so the web client
// (and any future client) never reimplements it.
//
// Precedence: session title (/rename beats the AI title, resolved upstream
// in titles.mjs) > cwd basename. Duplicate labels get stable #N suffixes,
// anchored on firstSeenAt so the numbering never reshuffles as sessions
// change state or activity.

function shortCwd(cwd) {
  const parts = String(cwd ?? "").split(/[\\/]/).filter(Boolean);
  return parts.slice(-1)[0] ?? "?";
}

function baseLabel(s) {
  const title = s.title ? String(s.title).trim() : "";
  const label = title || shortCwd(s.cwd);
  return label.length > 26 ? label.slice(0, 25) + "…" : label;
}

// sessions: [{ id, title, cwd, firstSeenAt, startedAt }] -> Map(id -> label)
export function sessionLabels(sessions) {
  const counts = new Map();
  for (const s of sessions) counts.set(baseLabel(s), (counts.get(baseLabel(s)) ?? 0) + 1);
  const seen = new Map();
  const labels = new Map();
  const byStart = [...sessions].sort(
    (a, b) => (a.firstSeenAt ?? a.startedAt) - (b.firstSeenAt ?? b.startedAt) || String(a.id).localeCompare(String(b.id)),
  );
  for (const s of byStart) {
    const name = baseLabel(s);
    if ((counts.get(name) ?? 0) > 1) {
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      labels.set(s.id, `${name} #${n}`);
    } else labels.set(s.id, name);
  }
  return labels;
}
