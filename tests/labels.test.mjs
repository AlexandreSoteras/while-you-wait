import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionLabels } from "../src/labels.mjs";

test("title beats cwd basename", () => {
  const labels = sessionLabels([
    { id: "a", title: "api-refactor", cwd: "C:\\repos\\shop", firstSeenAt: 1 },
    { id: "b", title: null, cwd: "C:\\repos\\shop-docs", firstSeenAt: 2 },
  ]);
  assert.equal(labels.get("a"), "api-refactor");
  assert.equal(labels.get("b"), "shop-docs");
});

test("duplicate labels get stable #N suffixes anchored on firstSeenAt", () => {
  const sessions = [
    { id: "young", title: null, cwd: "/repos/shop", firstSeenAt: 200 },
    { id: "old", title: null, cwd: "/repos/shop", firstSeenAt: 100 },
  ];
  const labels = sessionLabels(sessions);
  assert.equal(labels.get("old"), "shop #1"); // oldest session keeps #1 …
  assert.equal(labels.get("young"), "shop #2");
  // … regardless of the order the sessions arrive in (state changes reorder them)
  const reordered = sessionLabels([...sessions].reverse());
  assert.equal(reordered.get("old"), "shop #1");
  assert.equal(reordered.get("young"), "shop #2");
});

test("unique labels get no suffix", () => {
  const labels = sessionLabels([
    { id: "a", title: null, cwd: "/repos/shop", firstSeenAt: 1 },
    { id: "b", title: null, cwd: "/repos/blog", firstSeenAt: 2 },
  ]);
  assert.equal(labels.get("a"), "shop");
  assert.equal(labels.get("b"), "blog");
});
