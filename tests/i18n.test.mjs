import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Pin the environment BEFORE importing: detection reads env/file at load.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wyw-lang-"));
process.env.WYW_LANG_FILE = path.join(dir, "lang");
process.env.WYW_LANG = "en";
const { t, lang, setLang, dictionaries } = await import("../src/i18n.mjs");

test("both dictionaries expose exactly the same keys", () => {
  const en = Object.keys(dictionaries.en).sort();
  const fr = Object.keys(dictionaries.fr).sort();
  assert.deepEqual(fr, en);
});

test("t interpolates every {param}", () => {
  assert.equal(lang(), "en");
  assert.equal(t("running", { cmd: "node x.mjs" }), "Running node x.mjs…");
  const s = t("card_progress", { n: 2, total: 5, known: 1, again: 0 });
  assert.equal(s.includes("{"), false);
  assert.match(s, /2\/5/);
});

test("setLang switches, persists, and normalizes variants", () => {
  assert.equal(setLang("fr-FR"), "fr");
  assert.equal(lang(), "fr");
  assert.match(t("no_activities"), /Aucune activité/);
  assert.equal(fs.readFileSync(process.env.WYW_LANG_FILE, "utf8"), "fr");
  assert.equal(setLang("de"), "en"); // unsupported -> en
});

test("unknown keys fall back to the key itself, never throw", () => {
  assert.equal(t("nope_not_a_key"), "nope_not_a_key");
});
