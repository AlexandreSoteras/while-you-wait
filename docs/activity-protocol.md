# wyw activity protocol

How third-party activities plug into the while-you-wait activity host —
rendered identically by the TUI and the web client. Two forms, both
implemented: one-shot content providers (v0) and interactive session
activities (v1). Built-in activities (`quiz`, `info`, `game`) are catalogued
in [activities.md](activities.md); this document covers the `custom`
extension point.

## Design principles

1. **Any language.** An activity is an executable. If it can print JSON, it
   can be an activity — no SDK, no npm package required.
2. **Committed config must never execute silently.** Activity commands live
   in `.claude/wyw.json`, which is committed to the repo. Pulling a branch
   must never run code on your machine: every command requires a one-time
   per-user, per-project approval (stored in `~/.wyw/trust.json`).
3. **The host owns the frame.** Activities produce content; the host renders
   the session strip, tabs, pause states, and key routing. An activity never
   fights the host for the terminal.

---

## v0 — one-shot content providers (implemented)

```json
{ "type": "custom", "title": "My activity", "command": "node scripts/my-activity.mjs" }
```

Lifecycle: on first display (after trust approval), the host — inside the daemon — runs `command`
with `cwd` = the Claude session's project directory, a 60s timeout, and
captures stdout. The process must exit; its output decides the renderer:

| stdout shape | rendered as |
|---|---|
| `{ "title": "...", "cards": [{ "question": "...", "answer": "..." }] }` | flashcard quiz (reveal / knew-it / again) |
| `{ "title": "...", "cards": [{ "question": "...", "choices": ["...", "..."], "correct": 0 }] }` | multiple-choice quiz (pick 1-N, graded) — card shapes can be mixed |
| `{ "title": "...", "body": "..." }` | info card |
| `{ "title": "...", "pages": ["...", "..."] }` | paginated info card (`space`/`p` flip pages) |
| anything else / non-JSON / non-zero exit | error card |

What v0 gives you: **dynamic content** — the command can read the repo, call
APIs, or ask an LLM (see `examples/custom-activities/quiz-from-diff.mjs`,
which quizzes you on the current git diff via `claude -p`).

What v0 cannot do: **behavior**. No custom keys, no live updates, no state —
the process is dead by the time the user interacts.

---

## v1 — session activities (implemented)

Goal: let an external executable be a *fully interactive* activity — an AI
chat, a typing trainer, a tetris — with the same trust model and without
linking against wyw.

```json
{ "type": "custom", "mode": "session", "title": "AI pair-chat", "command": "python chat_activity.py" }
```

### Transport

JSON Lines over stdio: one JSON object per line, host → activity on stdin,
activity → host on stdout. stderr is kept as a 10-line in-memory tail; its
last 2 non-empty lines are shown in the error card if the activity dies.
The process starts when the user approves the trust prompt (or, once
trusted, when its tab is displayed). On stop — a client reloads (`R`) or
relaunches it — the host sends a `quit` message and force-kills the whole
process tree 2s later; at daemon shutdown the kill is immediate.

### Messages, host → activity

| message | when |
|---|---|
| `{"event":"init","protocol":1,"width":72,"height":16,"session":{"id":"...","cwd":"...","state":"working","title":"...","transcript_path":"..."}}` | once, first line — `width` is the real usable column count; longer lines wrap |
| `{"event":"key","key":"a"}` | a key pressed while the activity is focused; arrows arrive as `"up" "down" "left" "right"`, plus `"space"`, `"enter"`, `"backspace"`. **Reserved, never forwarded**: `+` and `-` (activity switching, in every client), `tab`/`ctrl+c` (TUI), `Tab` (web). Everything else is forwarded — including `q`, `a` and other punctuation — so text input works. |
| `{"event":"state","session":{...}}` | the watched Claude session changed (working / needs_you / idle) |
| `{"event":"visible"}` / `{"event":"hidden"}` | the user switched to / away from this tab — pause timers or polling while hidden |
| `{"event":"pause"}` / `{"event":"resume"}` | Claude needs the user (activity frozen under the pause banner) / resumed |
| `{"event":"quit"}` | shut down now; you have 2s |

### Messages, activity → host

| message | effect |
|---|---|
| `{"render":{"lines":["...", "..."]}}` | replace the activity body. A line is a string, a styled object `{"t":"...","style":"bold\|dim\|green\|red\|yellow\|blue\|gray"}`, or an **array of styled segments** for multi-color lines (e.g. a game board row). The host keeps at most 40 lines per frame and truncates each line/segment to 400 chars; clients wrap or scroll long lines. |
| `{"title":"..."}` | update the tab label |
| `{"bell":true}` | request attention (rate-limited to one per 5s; forwarded to clients in the frame — the TUI beeps, the web client currently ignores it) |
| `{"error":"..."}` | show an error card and stop the process |

### Rules

- **Render is pull-free**: the activity pushes renders whenever it wants
  (its own timers, network events); clients just display the latest frame.
  No `tick` from the host — activities own their cadence.
- **Pause is authoritative**: after `pause`, renders are still accepted and
  shown under the "Claude needs you" banner, but keys are not forwarded.
- **Crash handling**: if the process exits uninvited or emits a malformed
  line 3 times, the host shows an error card with the last 2 stderr lines and
  does not restart it until the user presses `r`.
- **Versioning**: `init.protocol` is the contract version. An activity that
  needs a newer protocol should print `{"error":"requires protocol >= N"}`.
- **Same trust gate as v0** — `mode: "session"` changes nothing about
  approval.

### Deferred to a later protocol version

- Terminal resize events (`{"event":"resize",...}`).
- Per-activity persistent storage (scores, streaks): host-provided KV file vs
  letting activities write their own files under `~/.wyw/data/<hash>/`.
- Render coalescing/rate-limiting for slow terminals.

Reference implementations, simplest first:

- `examples/custom-activities/echo-activity.mjs` — minimal protocol skeleton
  (exercised by `tests/session-activity.test.mjs`)
- `examples/custom-activities/typing-trainer.mjs` — keyboard-driven game state
- `examples/custom-activities/diff-review.mjs` — LIVE review of the agent's
  work: polls `git diff HEAD`, hunk navigation, flag & write notes to
  `.claude/wyw-review.md`
- `examples/custom-activities/repo-chat.mjs` — chat with a second Claude
  about the repo (`claude -p` per message), async with spinner while you
  keep typing
