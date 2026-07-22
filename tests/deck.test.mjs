import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeck, normalizeCard } from "../src/deck.mjs";

test("parses title and cards from markdown", () => {
  const deck = parseDeck(`# My deck

## Q: First question?
First answer.

## Q: Second question?
Answer line one.
Answer line two.
`);
  assert.equal(deck.title, "My deck");
  assert.equal(deck.cards.length, 2);
  assert.equal(deck.cards[0].question, "First question?");
  assert.equal(deck.cards[0].answer, "First answer.");
  assert.match(deck.cards[1].answer, /line one\.\nAnswer line two\./);
});

test("cards without an answer are dropped", () => {
  const deck = parseDeck(`# D
## Q: Orphan question?
## Q: Real question?
Real answer.
`);
  assert.equal(deck.cards.length, 1);
  assert.equal(deck.cards[0].question, "Real question?");
});

test("empty or invalid input yields an empty deck", () => {
  assert.equal(parseDeck("").cards.length, 0);
  assert.equal(parseDeck(null).cards.length, 0);
  assert.equal(parseDeck("").title, "Untitled deck");
});

test("handles CRLF line endings (Windows decks)", () => {
  const deck = parseDeck("# D\r\n## Q: Q1?\r\nA1.\r\n");
  assert.equal(deck.cards.length, 1);
  assert.equal(deck.cards[0].answer, "A1.");
});

test("a card with dash choices becomes multiple-choice, * marks the answer", () => {
  const deck = parseDeck(`# D
## Q: Where do features merge?
- main
- *develop
- release
`);
  const card = deck.cards[0];
  assert.deepEqual(card.choices, ["main", "develop", "release"]);
  assert.equal(card.answerIndex, 1);
  assert.equal(card.answer, "develop");
});

test("flashcards and choice cards mix in one deck", () => {
  const deck = parseDeck(`# D
## Q: Open one?
Free text answer.
## Q: Choice one?
- *yes
- no
`);
  assert.equal(deck.cards[0].choices, undefined);
  assert.equal(deck.cards[1].choices.length, 2);
});

test("a single dash line stays a plain flashcard answer", () => {
  const deck = parseDeck("# D\n## Q: Q?\n- just a bullet in the answer\n");
  assert.equal(deck.cards[0].choices, undefined);
});

test("normalizeCard handles both external shapes and bad indexes", () => {
  assert.equal(normalizeCard({ question: "q", answer: "a" }).answer, "a");
  const mc = normalizeCard({ question: "q", choices: ["a", "b", "c"], correct: 2 });
  assert.equal(mc.answerIndex, 2);
  assert.equal(mc.answer, "c");
  assert.equal(normalizeCard({ question: "q", choices: ["a", "b"], correct: 9 }).answerIndex, 0);
  assert.equal(normalizeCard({ question: "q" }), null);
  assert.equal(normalizeCard(null), null);
});

test("a starless bullet list stays a flashcard (no silent guess at the answer)", () => {
  const deck = parseDeck("# D\n## Q: Q?\n- option a\n- option b\n- option c\n");
  assert.equal(deck.cards[0].choices, undefined);
  assert.match(deck.cards[0].answer, /option a/);
});
