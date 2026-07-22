// Deck parser. Decks are plain markdown, committed to the repo. Two card
// styles can be mixed freely in one deck:
//
//   # Deck title
//   ## Q: Open flashcard — what does UserPromptSubmit signal?
//   That Claude started working on a new prompt.   <- free-text answer
//   ## Q: Multiple choice — where do features get merged?
//   - main
//   - *develop          <- the * marks the correct choice
//   - release

export function parseDeck(markdown) {
  const lines = String(markdown ?? "").split(/\r?\n/);
  let title = "Untitled deck";
  const cards = [];
  let current = null;

  for (const line of lines) {
    const q = line.match(/^##\s*Q:\s*(.+)$/);
    if (q) {
      if (current) cards.push(finalize(current));
      current = { question: q[1].trim(), answerLines: [] };
      continue;
    }
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !current) {
      title = h1[1].trim();
      continue;
    }
    if (current) current.answerLines.push(line);
  }
  if (current) cards.push(finalize(current));

  return { title, cards: cards.filter((c) => c.answer.length > 0) };
}

function finalize({ question, answerLines }) {
  const choiceLines = answerLines.filter((l) => /^\s*-\s+\S/.test(l));
  const hasStar = choiceLines.some((l) => l.replace(/^\s*-\s+/, "").trim().startsWith("*"));
  // Multiple-choice needs an explicit correct answer; a starless bullet
  // list is just a flashcard answer written as bullets.
  if (choiceLines.length >= 2 && hasStar) {
    let answerIndex = 0;
    const choices = choiceLines.map((l, i) => {
      const text = l.replace(/^\s*-\s+/, "").trim();
      if (text.startsWith("*")) {
        answerIndex = i;
        return text.replace(/^\*\s*/, "");
      }
      return text;
    });
    return { question, choices, answerIndex, answer: choices[answerIndex] };
  }
  return { question, answer: answerLines.join("\n").trim() };
}

// Normalize an externally-provided card (custom activities) to the internal
// shape. Accepts { question, answer } or { question, choices, correct }.
export function normalizeCard(c) {
  if (!c?.question) return null;
  if (Array.isArray(c.choices) && c.choices.length >= 2) {
    const idx = Number.isInteger(c.correct) && c.correct >= 0 && c.correct < c.choices.length ? c.correct : 0;
    const choices = c.choices.map(String);
    return { question: String(c.question), choices, answerIndex: idx, answer: choices[idx] };
  }
  if (c.answer) return { question: String(c.question), answer: String(c.answer) };
  return null;
}
