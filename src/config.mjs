// Loads the project-level wyw config, committed in the repo at
// .claude/wyw.json — this is what a team lead pushes to the whole team.

import fs from "node:fs";
import path from "node:path";
import { t } from "./i18n.mjs";

export const CONFIG_RELATIVE_PATH = path.join(".claude", "wyw.json");

// Projects without a committed config still get the zero-risk built-ins:
// a welcome card and a game. (Never put a `custom` command in here — the
// default config must not introduce anything that can execute.) Built as a
// function so the card follows the current UI language.
const defaultConfig = () => ({
  activities: [
    { type: "info", title: t("welcome_title"), body: t("welcome_body") },
    { type: "game", game: "snake" },
  ],
});

export function loadConfig(cwd) {
  if (!cwd) return { config: defaultConfig(), source: "default" };
  const file = path.join(cwd, CONFIG_RELATIVE_PATH);
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.activities)) {
      return { config: defaultConfig(), source: "default", error: "activities must be an array" };
    }
    return { config: parsed, source: file };
  } catch (err) {
    if (err.code === "ENOENT") return { config: defaultConfig(), source: "default" };
    return { config: defaultConfig(), source: "default", error: String(err.message ?? err) };
  }
}

// Resolve a file referenced by the config (e.g. a deck), refusing anything
// that escapes the project directory. The config is committed to the repo,
// so treat it like repo content: it must not read arbitrary files on disk.
// realpath both sides so a committed symlink cannot smuggle reads outside
// the project; compare case-insensitively on Windows.
export function resolveProjectFile(cwd, relative) {
  if (!cwd || !relative) return null;
  let resolved;
  let root;
  try {
    resolved = fs.realpathSync(path.resolve(cwd, relative));
    root = fs.realpathSync(path.resolve(cwd));
  } catch {
    return null; // must exist to be readable anyway
  }
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  if (!norm(resolved).startsWith(norm(root + path.sep))) return null;
  return resolved;
}
