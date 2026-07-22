import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sessionTitle, resetTitleCache } from "../src/titles.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wyw-titles-"));
let n = 0;
const tmpFile = () => path.join(dir, `t${n++}.jsonl`);
const line = (o) => JSON.stringify(o) + "\n";

beforeEach(() => resetTitleCache());

test("returns the ai title when present", () => {
  const f = tmpFile();
  fs.writeFileSync(f, line({ type: "ai-title", aiTitle: "Refactor auth" }));
  assert.equal(sessionTitle(f), "Refactor auth");
});

test("a /rename custom title wins over the ai title", () => {
  const f = tmpFile();
  fs.writeFileSync(f,
    line({ type: "ai-title", aiTitle: "Boring auto title" }) +
    line({ type: "custom-title", customTitle: "lolwhat" }) +
    line({ type: "ai-title", aiTitle: "Later auto title" }));
  assert.equal(sessionTitle(f), "lolwhat");
});

test("incremental reads pick up a rename appended after the first call", () => {
  const f = tmpFile();
  fs.writeFileSync(f, line({ type: "ai-title", aiTitle: "First" }));
  assert.equal(sessionTitle(f), "First");
  fs.appendFileSync(f, line({ type: "custom-title", customTitle: "Renamed" }));
  assert.equal(sessionTitle(f), "Renamed");
});

test("ignores unrelated and malformed lines", () => {
  const f = tmpFile();
  fs.writeFileSync(f,
    line({ type: "user", message: "hello" }) +
    'not json at all\n' +
    line({ type: "ai-title", aiTitle: "Survives" }));
  assert.equal(sessionTitle(f), "Survives");
});

test("missing file or path yields null without throwing", () => {
  assert.equal(sessionTitle(path.join(dir, "nope.jsonl")), null);
  assert.equal(sessionTitle(null), null);
});

test("an empty custom title falls back to the ai title", () => {
  const f = tmpFile();
  fs.writeFileSync(f,
    line({ type: "ai-title", aiTitle: "Auto" }) +
    line({ type: "custom-title", customTitle: "" }));
  assert.equal(sessionTitle(f), "Auto");
});
