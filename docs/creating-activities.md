# Creating activities

Everything you need to build your own activity for while-you-wait — from a
one-line config entry to a fully interactive process in any language.

An **activity** is what the wyw clients — the TUI and the web page — show for a Claude Code session while the
agent works. Activities are declared per project in `.claude/wyw.json`,
which is **committed to the repo**: whoever has the plugin and pulls your
project gets your activities.

There are three levels of effort. Start at the lowest one that fits.

---

## Level 0 — no code: decks and info cards

### Flashcards & multiple-choice quizzes

Add a markdown deck and point a `quiz` activity at it:

```json
{ "activities": [ { "type": "quiz", "deck": ".claude/decks/onboarding.md" } ] }
```

```markdown
# Onboarding deck

## Q: Open question (flashcard)?
Free-text answer. You self-grade: "I knew it" / "again".

## Q: Multiple choice (graded for real)?
- a wrong choice
- *the right choice     ← the * marks the correct one
- another wrong choice
```

Both card styles mix freely in one deck. `wyw init` scaffolds a starter
deck. Deck paths are resolved inside the project only (no `../` escapes).

### Info cards

Static content straight from the config — conventions, links, reminders:

```json
{ "type": "info", "title": "Team conventions", "body": "PRs need one approval. CI must be green." }
```

Replace `body` with `pages` (an array of strings) to paginate several topics
inside one card — readers flip with `space`/`p`.

### Built-in games

```json
{ "type": "game", "game": "snake" }
```

Built-in games live in `src/games/` (see Level 3 to add one).

---

## Level 1 — one-shot content providers (`custom`)

Any executable that prints JSON to stdout becomes an activity. It runs once
(60s timeout, cwd = the project directory), exits, and its output picks the
renderer:

| stdout shape | rendered as |
|---|---|
| `{ "title", "cards": [{ "question", "answer" }] }` | flashcard quiz |
| `{ "title", "cards": [{ "question", "choices": ["..."], "correct": 0 }] }` | multiple-choice quiz |
| `{ "title", "body" }` | info card |
| anything else / non-zero exit | error card |

```json
{ "type": "custom", "title": "Quiz from diff", "command": "node scripts/quiz-from-diff.mjs" }
```

Because it's "just an executable", it can read the repo, call an API, or ask
an LLM. The shipped example `examples/custom-activities/quiz-from-diff.mjs`
pipes the current `git diff` into headless `claude -p` and returns a
multiple-choice quiz about the changes Claude is making right now.

Minimal example in any language (here, Python):

```python
#!/usr/bin/env python3
import json, subprocess
todos = subprocess.run(["git", "grep", "-n", "TODO"], capture_output=True, text=True).stdout
print(json.dumps({"title": "TODOs in this repo", "body": todos[:2000] or "None! 🎉"}))
```

```json
{ "type": "custom", "title": "TODO list", "command": "python scripts/todos.py" }
```

---

## Level 2 — interactive session activities (`"mode": "session"`)

A long-running process that IS the activity: it receives every keystroke and
pushes frames back. This is how `diff-review` (live review of the agent's
edits) and `repo-chat` (chat with a second Claude) work.

```json
{ "type": "custom", "mode": "session", "title": "My activity", "command": "python my_activity.py" }
```

**Transport**: JSON Lines over stdio. One JSON object per line. Host → you
on stdin, you → host on stdout. stderr is kept for error reporting. The full
contract is in [activity-protocol.md](activity-protocol.md); the short
version:

You receive:
- `{"event":"init","protocol":1,"width":72,"height":16,"session":{...}}` — once; `session` has `id`, `cwd`, `state`, `title`, `transcript_path`
- `{"event":"key","key":"a"}` — every key while you're focused (arrows as `up/down/left/right`, plus `space`, `enter`, `backspace`; you get almost the whole keyboard, including `q` — only `+`/`-` and the clients' `tab`/`ctrl+c` stay reserved for navigation)
- `{"event":"pause"}` / `{"event":"resume"}` — Claude needs the user / resumed
- `{"event":"visible"}` / `{"event":"hidden"}` — your tab gained/lost focus
- `{"event":"state","session":{...}}` — the watched session changed state
- `{"event":"quit"}` — exit now (2s grace)

You send:
- `{"render":{"lines":["plain", {"t":"styled","style":"green"}]}}` — replace your body; styles: `bold`, `dim`, `green`, `red`, `yellow`, `blue`, `gray` (a line can also be an array of styled segments for multi-color rows)
- `{"title":"New tab label"}` · `{"bell":true}` · `{"error":"fatal message"}`

**The 12-line skeleton** (`examples/custom-activities/echo-activity.mjs`):

```js
import readline from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.event === "init") out({ render: { lines: ["ready"] } });
  if (msg.event === "key") out({ render: { lines: ["key:" + msg.key] } });
  if (msg.event === "quit") process.exit(0);
});
```

Rules that keep you a good citizen:
- **Push renders at your own cadence** — the host never ticks you. Use your
  own timers for animation; stop them on `pause`/`hidden`.
- **Never block your stdin loop** — do slow work (LLM calls, network) with
  async spawns, and render a spinner meanwhile (see `repo-chat.mjs`).
- **Crash honestly** — if you print malformed JSON 3 times or exit
  uninvited, the host shows an error card with your last stderr lines and a
  `[r] restart` key.

**Testing without a client** — pipe protocol messages straight in:

```bash
( echo '{"event":"init","protocol":1,"session":{"cwd":"."}}'
  echo '{"event":"key","key":"n"}'
  echo '{"event":"quit"}' ) | node my-activity.mjs
```

Every line your activity prints is a message you can assert on. The repo's
own smoke tests work exactly like this.

---

## Level 3 — built-in games (contributing to the core)

Built-in games are ES modules in `src/games/` exporting
`create() → { onKey(rawKey), tick(), render() → lines }`.
The host ticks visible games fast (~9/s) and routes them the arrow keys.
Terminal cells are ~2:1, so use two characters per game cell to look square
(see `snake.mjs`). Register the module in the `GAMES` map in
`src/activities.mjs`.

---

## The trust model (read this before shipping a custom activity)

`.claude/wyw.json` is repo content: **pulling a branch must never execute
code**. So every `custom` command needs a per-user, per-project approval in
either client (`[y] trust & run`), stored in `~/.wyw/trust.json`. The
approval is bound to the project path, the command string, **and the content
of the script the command points at**. Design consequences:

- Changing the command string re-triggers approval — and so does changing
  the *content* of an already-trusted script (a `git pull` that rewrites it
  silently revokes its trust).
- Never write a custom activity that builds shell commands from untrusted
  input (file contents, network data) — you inherit the user's trust.

## Shipped examples, simplest first

| file | level | shows |
|---|---|---|
| `examples/decks/onboarding.md` | 0 | mixed flashcard + multiple-choice deck |
| `examples/custom-activities/echo-activity.mjs` | 2 | minimal protocol skeleton (used by the tests) |
| `examples/custom-activities/quiz-from-diff.mjs` | 1 | LLM-generated quiz about the current git diff (`claude -p` via stdin, JSON hardening) |
| `examples/custom-activities/typing-trainer.mjs` | 2 | keyboard-driven game state, live WPM |
| `examples/custom-activities/diff-review.mjs` | 2 | live review of the agent's edits: `git diff` polling, hunk navigation, flag → notes file |
| `examples/custom-activities/repo-chat.mjs` | 2 | async LLM chat with spinner, line editor, `WYW_CHAT_CMD` test override |
