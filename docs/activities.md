# Activities — catalogue & configuration

Everything that can appear in the activity pane, how to configure it, and how
to drive it. For building your **own** activities, see
[Creating activities](creating-activities.md).

Activities are declared per project in `.claude/wyw.json`, **committed with
the repo**: whoever has the plugin and pulls your project gets your
activities. Each Claude Code session keeps its own activity state and scores;
`+` / `-` switch tabs, and the config hot-reloads when the file changes on
disk (`R` re-reads decks too).

```json
{
  "activities": [
    { "type": "quiz", "deck": ".claude/decks/onboarding.md" },
    { "type": "info", "title": "Team conventions", "body": "PRs need one approval..." },
    { "type": "game", "game": "snake" },
    { "type": "custom", "mode": "session", "title": "Typing trainer",
      "command": "node examples/custom-activities/typing-trainer.mjs" },
    { "type": "custom", "mode": "session", "title": "Live review",
      "command": "node examples/custom-activities/diff-review.mjs" },
    { "type": "custom", "mode": "session", "title": "Repo chat",
      "command": "node examples/custom-activities/repo-chat.mjs" },
    { "type": "custom", "title": "Quiz from diff",
      "command": "node examples/custom-activities/quiz-from-diff.mjs" }
  ]
}
```

The array order is the tab order. Put activities that cost something (an LLM
call, a network request) **last**, so surfing through tabs never triggers
them by accident.

> **Note on the `examples/` paths**: they resolve as-is inside this repo.
> In your own project, copy the script into your repo and point the command
> at that copy — custom commands run from *your* project directory, and the
> trust model binds the approval to the script content it finds there.

---

## Built-in types

### `quiz` — flashcards & graded multiple-choice

```json
{ "type": "quiz", "deck": ".claude/decks/onboarding.md" }
```

Decks are markdown files, committed to the repo. Two card styles mix freely:

```markdown
## Q: Open question (flashcard)?
Free-text answer. You self-grade.

## Q: Where do features get merged?
- main
- *develop        ← the * marks the correct choice
- release
```

- **Flashcards**: `space` reveals the answer, then `1` = knew it, `2` = again.
- **Multiple-choice**: press the choice number — graded for real, your ✓/✗
  tally accumulates per session. `space` moves on.
- Deck paths are confined to the project directory (no `../` escapes,
  symlinks resolved). `R` reloads decks after an edit or a `git pull`.

### `info` — static cards

```json
{ "type": "info", "title": "Team conventions", "body": "PRs need one approval. CI must be green." }
```

Conventions, links, reminders — anything worth keeping in front of the team.

For several topics without multiplying tabs, use `pages` instead of `body` —
one card, flipped with `space` (next) / `p` (previous), with a
`page 2/3` indicator:

```json
{ "type": "info", "title": "Team handbook", "pages": [
  "— Conventions —\nPRs need one approval. CI must be green.",
  "— Infra —\nAPI on AWS eu-west-3. Secrets live in Vault.",
  "— Deploy —\nMerge to main -> staging. Tag -> prod."
] }
```

### `game` — built-in games

```json
{ "type": "game", "game": "snake" }
```

Currently: **snake**. Arrow keys steer, `space` restarts after a crash. Games
tick only while a client is watching their tab, and they pause with
everything else when Claude needs you.

---

## Shipped custom activities

These live in `examples/custom-activities/` and are declared as `custom`
entries (see the config above). They are ordinary external processes speaking
the [activity protocol](activity-protocol.md) — copy them, edit them, or use
them as templates. Being `custom` commands, they require a one-time
per-user approval the first time they run ([why](creating-activities.md#the-trust-model)).

### Live review (`diff-review.mjs`) — supervise the agent's edits

Watches `git diff` (refreshed every 2s) and shows **the changes Claude is
producing, as it produces them**, hunk by hunk. The wait becomes agent
supervision: when Claude hands over, your review is already done.

| key | action |
|---|---|
| `n` / `p` | next / previous hunk |
| `j` / `k` | scroll inside a hunk |
| `o` | mark hunk OK (toggle) |
| `x` | flag hunk for discussion (toggle) |
| `w` | write flagged hunks to `.claude/wyw-review.md` (also written on quit) |

The notes file is ready to paste back to Claude: *"see my review notes in
`.claude/wyw-review.md`"*.

### Repo chat (`repo-chat.mjs`) — a second brain on the repo

Chat with a *second* Claude about the repo while the main one works: explore
the codebase, sanity-check an approach, draft the next task's spec. Type your
message, `enter` sends it; each message runs one headless `claude -p` in the
project directory (a spinner shows while it thinks). Requires the `claude`
CLI on your PATH.

### Quiz from diff (`quiz-from-diff.mjs`) — LLM quiz about the current changes

One-shot content provider: pipes the current `git diff` into headless
`claude -p` and renders a graded multiple-choice quiz about the changes
Claude is making *right now*. **Costs an API call each time it loads** — keep
it last in the config.

### Typing trainer (`typing-trainer.mjs`) — live-WPM typing test

Type the sentence; mistakes show as `·`, finish to get your WPM and a new
sentence. A good demo of an interactive activity owning the whole keyboard.

### Echo (`echo-activity.mjs`) — the protocol skeleton

Twelve lines that answer every keystroke. Not useful in itself — it's the
file to copy when starting [your own session activity](creating-activities.md#level-2--interactive-session-activities-mode-session).

---

## Common behaviors

- **Pause**: when Claude needs you, the current activity freezes under a red
  banner (bell in the TUI). `enter` dismisses the pause; `--strict-pause`
  makes it a hard lock.
- **Keyboard ownership**: a focused interactive activity receives the whole
  keyboard — including `q`. Quit becomes `ctrl+c`; the footer always says so.
- **Trust**: `custom` commands never run silently — first run asks for a
  per-user approval bound to the project, the command, and the script's
  content. A `git pull` that rewrites an approved script revokes its trust.
  Details in [Creating activities](creating-activities.md#the-trust-model).
