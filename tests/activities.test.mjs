import { test } from "node:test";
import assert from "node:assert/strict";
import { buildActivities, trustKey } from "../src/activities.mjs";

const DECK = { title: "Deck", cards: [{ question: "Q?", answer: "A." }] };

test("builds a quiz activity when its deck is available", () => {
  const acts = buildActivities({ activities: [{ type: "quiz", deck: "d.md" }] }, { "d.md": DECK });
  assert.equal(acts.length, 1);
  assert.equal(acts[0].kind, "quiz");
  assert.equal(acts[0].deck.cards.length, 1);
});

test("a quiz with a missing deck degrades to an explanatory info card", () => {
  const acts = buildActivities({ activities: [{ type: "quiz", deck: "missing.md" }] }, {});
  assert.equal(acts[0].kind, "info");
  assert.match(acts[0].body, /missing\.md/);
});

test("builds info and game activities", () => {
  const acts = buildActivities({ activities: [
    { type: "info", title: "T", body: "B" },
    { type: "game", game: "snake" },
  ] }, {});
  assert.equal(acts[0].kind, "info");
  assert.equal(acts[1].kind, "game");
  assert.equal(typeof acts[1].game.tick, "function");
  assert.equal(typeof acts[1].game.render, "function");
});

test("info pages build a paginated card; junk entries are filtered", () => {
  const acts = buildActivities({ activities: [{ type: "info", title: "T", pages: ["one", "", 42, "two"] }] }, {});
  assert.equal(acts[0].kind, "info");
  assert.deepEqual(acts[0].pages, ["one", "two"]);
  assert.equal(acts[0].page, 0);
});

test("info with an empty pages array falls back to body", () => {
  const acts = buildActivities({ activities: [{ type: "info", title: "T", pages: [], body: "B" }] }, {});
  assert.equal(acts[0].pages, undefined);
  assert.equal(acts[0].body, "B");
});

test("an unknown game degrades to an info card listing available games", () => {
  const acts = buildActivities({ activities: [{ type: "game", game: "doom" }] }, {});
  assert.equal(acts[0].kind, "info");
  assert.match(acts[0].body, /snake/);
});

test("custom activities start untrusted — never auto-run from a pulled repo", () => {
  const acts = buildActivities({ activities: [{ type: "custom", command: "node x.mjs" }] }, {});
  assert.equal(acts[0].kind, "custom");
  assert.equal(acts[0].status, "untrusted");
});

test("trust keys are scoped per project AND per command", () => {
  const a = trustKey("C:\\proj", "node x.mjs");
  assert.equal(a, trustKey("C:\\proj", "node x.mjs"));
  assert.notEqual(a, trustKey("C:\\other", "node x.mjs"));
  assert.notEqual(a, trustKey("C:\\proj", "node y.mjs"));
});

test("empty or absent config yields no activities", () => {
  assert.equal(buildActivities(null, {}).length, 0);
  assert.equal(buildActivities({ activities: [] }, {}).length, 0);
});

test("null entries in the activities array are skipped, not fatal", () => {
  const acts = buildActivities({ activities: [null, { type: "info", title: "T", body: "B" }, 42] }, {});
  assert.equal(acts.length, 1);
  assert.equal(acts[0].kind, "info");
});

test("legacy boolean trust records are not honored", async () => {
  const os = await import("node:os");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wyw-legacy-"));
  process.env.WYW_TRUST_FILE = path.join(dir, "trust.json");
  const { trustKey: keyOf, isTrusted } = await import("../src/activities.mjs?legacytest");
  fs.writeFileSync(process.env.WYW_TRUST_FILE, JSON.stringify({ [keyOf(dir, "node x.mjs")]: true }));
  assert.equal(isTrusted(dir, "node x.mjs"), false); // pre-content-binding records must re-prompt
});

test("trust is bound to script content: editing a trusted script revokes it", async (t) => {
  const os = await import("node:os");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wyw-trust-"));
  process.env.WYW_TRUST_FILE = path.join(dir, "trust.json");
  const { trust, isTrusted } = await import("../src/activities.mjs?trusttest");
  const script = path.join(dir, "act.mjs");
  fs.writeFileSync(script, "console.log(1)");
  const cmd = `node ${script}`;
  trust(dir, cmd);
  assert.equal(isTrusted(dir, cmd), true);
  fs.writeFileSync(script, "console.log(2)"); // content changed after approval
  assert.equal(isTrusted(dir, cmd), false);
});
