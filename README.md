<p align="center"><img src="docs/logo.png" width="220" alt="while-you-wait — an hourglass whose sand becomes pixels, inside a terminal window"></p>

# while-you-wait

> Your AI agent is working. Make the wait worth it.

**while-you-wait** is a [Claude Code](https://code.claude.com) plugin that turns your agent's thinking time into *your* time. Keep a small companion next to your Claude Code session(s) — a **terminal UI in a split** or the **same thing in your browser** — and while Claude works, it offers you activities: **review Claude's edits live**, chat with a second Claude about the repo, drill flashcards, train your typing, or play snake — and it snaps you back the second Claude needs you.

Activities are configured in `.claude/wyw.json`, **committed with your repo**: a team lead pushes onboarding quizzes and conventions once, and every developer on the project gets them automatically.

<p align="center"><img src="docs/demo.svg" alt="while-you-wait TUI demo: multi-session tracking, quiz, snake, needs-you pause" width="720"></p>

## Why?

Agentic coding created a new kind of dead time: 30 seconds to 15 minutes of watching a spinner — too short to context-switch, too long to stare. Existing tools solve this *after the fact* (notifications when Claude is done) or *around it* (multi-session orchestrators). while-you-wait fills the wait itself — and its flagship activities turn that wait into **supervision of the agent's actual work**.

## Use cases

- **Team leads: push knowledge to your team** — activities are just files in the repo (`.claude/wyw.json` + markdown decks), so sharing them **is a commit**: write info cards and quizzes once (infra layout, deploy runbook, conventions, domain terms), push, and every developer gets them on their next `git pull` — no setup, no distribution step. Onboarding on autopilot: dead time becomes ramp-up time, and updating the repo updates the whole team.
- **Supervise instead of scrolling** — keep *Live review* open: Claude's edits appear hunk by hunk as it works; flag the ones to discuss, and when it hands over, your review notes are already written.
- **Think ahead with a second brain** — while the main session implements, use *Repo chat* to explore the codebase, sanity-check an approach, or draft the spec of the next task.
- **Grind a certification** — studying for AWS, Kubernetes, or any exam? Write (or generate) your questions as a graded multiple-choice deck: every Claude wait becomes a few scored questions, and your ✓/✗ tally shows where you stand.
- **Juggle several agents without losing the thread** — every Claude Code session shows as a named chip with its live state; the companion auto-follows whoever needs you and bells the moment one is blocked on a permission.
- **Second screen, browser comfort** — `wyw web` mirrors the exact same activities and state in a browser tab: park it on your other monitor while the terminal stays fullscreen.
- **Or just breathe** — quiz yourself, train your typing, play snake. It pauses itself when Claude needs you, so you never miss the handoff.

## How it works

```mermaid
flowchart LR
    CC[Claude Code sessions] -->|lifecycle hooks| E[emit.mjs]
    E -->|POST events| D[wyw daemon<br>127.0.0.1:4599]
    D -->|state machine per session| S[(working / needs_you / idle)]
    T[wyw tui<br>in a terminal split] -->|polls| D
    T --> A[activities:<br>quiz · info · games · custom]
    R[.claude/wyw.json + decks<br>committed to your repo] --> A
```

1. The plugin's **hooks** fire on Claude Code lifecycle events and forward them (fire-and-forget, never blocking Claude) to a tiny **local daemon**, spawned automatically on first use.
2. The daemon tracks **every session** — state (`working` / `needs_you` / `idle`), current tool, and the session's title (your `/rename` wins over the auto-generated one) — and **hosts the activities**: built-ins run in-process, external ones as bridged child processes.
3. Two thin clients render the host's frames and send keys back: the **TUI** (`wyw tui`, in a split pane) and the **web client** (`wyw web`). Activities are written once and work in both; both mirror the same activity instance, auto-follow the session that needs attention, and pause with a banner the moment Claude waits on you.

## Install

```
/plugin marketplace add AlexandreSoteras/while-you-wait
/plugin install while-you-wait@while-you-wait
```

The plugin gives Claude Code the hooks; the `wyw` command itself comes from
npm: `npm i -g while-you-wait` (or run it ad hoc with `npx while-you-wait tui`).

Then pick your client — same activities, same shared state, both can run at once:

```bash
wyw tui          # terminal client, in a split next to Claude
wyw web          # browser client (opens with a tokenized URL)
wyw tui --demo   # no Claude session? try it with simulated ones
```

Send any prompt to Claude Code — the session appears in both clients.

Works with every **local** Claude Code surface: the CLI, the **desktop app**
(Mac/Windows), and the **VS Code / JetBrains extensions** — they all run
sessions on your machine, where the hooks can reach the companion daemon.
(Claude Code on the *web* runs sessions in Anthropic's cloud, so a
local companion can't see them.)

<p align="center"><img src="docs/demo-web.gif" alt="the web client: named sessions, graded quiz, snake, then the typing trainer interrupted by the needs-you banner" width="640"><br><em>The same activities, mirrored in the browser (<code>wyw web</code>)</em></p>

## Configure a project

```bash
wyw init         # scaffolds .claude/wyw.json + an example deck — commit both
```

```json
{
  "activities": [
    { "type": "quiz", "deck": ".claude/decks/onboarding.md" },
    { "type": "info", "title": "Team conventions", "body": "PRs need one approval..." },
    { "type": "game", "game": "snake" },
    { "type": "custom", "mode": "session", "title": "Live review",
      "command": "node examples/custom-activities/diff-review.mjs" }
  ]
}
```

(The `examples/` paths work inside this repo; in your own project, copy the
script into your repo — commands run from your project directory.)

Four activity types: `quiz` (markdown decks — flashcards and graded
multiple-choice), `info` (static cards), `game` (built-in games), and
`custom` — **the extension point**: any executable, in any language, either
producing one-shot JSON content or running as a fully interactive process.

### What's in the box

- **Quiz decks** — flashcards and graded multiple-choice, mixed freely in one
  committed markdown file.
- **Info cards** — team conventions, links, reminders.
- **Snake** — the built-in game; pauses itself when Claude needs you.
- **Live review** — Claude's edits, hunk by hunk, *as it produces them*; flag
  hunks and get your review notes written for you.
- **Repo chat** — chat with a second Claude about the repo while the main one
  works.
- **Quiz from diff** — an LLM-generated quiz about the changes Claude is
  making right now.
- **Typing trainer** — live-WPM typing test.
- **Echo** — the 12-line protocol skeleton to copy when writing your own.

Every one runs identically in the TUI and the browser. Details — config,
keys, behavior — in the docs below.

## Documentation

- **[Activities — catalogue & configuration](docs/activities.md)** — every
  built-in type and shipped example: config, keys, behavior.
- **[Creating activities](docs/creating-activities.md)** — build your own,
  from a no-code deck to an interactive process in any language.
- **[Activity protocol reference](docs/activity-protocol.md)** — the
  JSON-lines contract external activities implement.

## Using the TUI

```
┌ while-you-wait · your agent is working — make the wait worth it ┐
│ ▸● backend-api   ● frontend!   ● docs   · [tab] switch · [a] auto│
│  CLAUDE IS WORKING  ⠹ Edit · 42s · 7 tool calls                 │
│  [Onboarding] Team conventions  snake  Live review  · ‹+›‹-›    │
│  ...current activity...                                          │
└ [R] reload config · [q] quit ────────────────────────────────────┘
```

- **Sessions**: every Claude Code session shows as a chip, labeled by its title (`/rename` respected) or project dir; duplicates numbered `#1 #2`. The TUI auto-follows the highest-priority session (`needs you` > `working` > `idle`); `tab` switches manually, `a` toggles auto-follow.
- **Activities**: `+` / `-` switch (also `,` `;` `[` `]`, and `←`/`→` outside games). Each session keeps its own activity state and scores.
- **Pause**: when Claude needs you — bell, red banner, activity frozen. Press `enter` to keep playing anyway (re-arms on the next wait), or run with `--strict-pause` to make it a hard lock.
- **Focused interactive activities get the whole keyboard** (yes, including `q` — quit becomes `ctrl+c`, the footer tells you).
- `R` reloads the session's config and decks after a `git pull` or edit.
- **The UI speaks English and French**: auto-detected from your locale, toggled with `L` (TUI) or the header switch (web), remembered across restarts.

### Options

| Flag / env | Effect |
|---|---|
| `--demo` | three simulated sessions, no Claude needed |
| `--auto-focus` / `WYW_TMUX_FOCUS=on` | tmux only: hand focus to Claude's pane when it needs you, return when it resumes (off by default) |
| `--strict-pause` / `WYW_STRICT_PAUSE=on` | the needs-you pause cannot be dismissed (enforced by the host: in live mode, set the env var where the daemon starts) |
| `WYW_PORT` | daemon port (default 4599) |
| `WYW_LANG` | UI language override (`en` / `fr`). Auto-detected from your OS locale; switch at runtime with `L` in the TUI or the FR/EN toggle in the web header — the choice persists in `~/.wyw/lang`. |

## CLI

```
wyw tui      the activity TUI (run in a split; --demo / --auto-focus / --strict-pause)
wyw web      the same thing in your browser (opens a tokenized URL)
wyw start    run the daemon in the foreground (hooks normally spawn it)
wyw status   current sessions as JSON
wyw init     scaffold .claude/wyw.json + an example deck
```

## Security model

- **Committed config never executes silently.** `custom` commands require a per-user, per-project approval in the TUI, stored in `~/.wyw/trust.json`. The approval is **bound to the script's content**: if a `git pull` rewrites an approved script, trust is revoked and the TUI re-asks. Pulling a branch can never run code on your machine.
- **The daemon is authenticated.** It binds to `127.0.0.1` and requires a per-user token (`~/.wyw/daemon-token`) on every request — other local processes can't spoof sessions or read your state. Transcript reads are confined to `~/.claude`.
- Deck paths are confined to the project directory — `../` escapes rejected, symlinks resolved before the check.
- Approving a custom activity grants it your shell privileges: review those scripts like any other PR content.

## Design decisions

- **Zero runtime dependencies, no build step.** Claude Code installs plugins by cloning the repo — it does not run `npm install`. Everything runs on plain Node ≥ 18 (`node:http`, `node:test`, global `fetch`, raw ANSI).
- **Hooks never block.** Hook scripts are fire-and-forget with short timeouts and always exit 0; the daemon is spawned detached and lazily (never from `SessionStart`, which is known to hang sessions with background children).
- **A TUI in a split, not an in-conversation widget.** Claude Code's input line is owned by Claude and blocked during a turn; hooks and the statusline are display-only. Interaction during the wait therefore requires a process with its own keyboard — the split pane is the closest honest fit, and it works for CLI and desktop users alike.
- **Activities are processes, not plugins-in-my-runtime.** The `custom` protocol (JSON lines over stdio) means any language, no SDK, no version coupling — and a crash in an activity can never take down the TUI.

## Development

```bash
git clone <this repo> && cd while-you-wait
npm test                  # node:test, zero deps
node bin/wyw.mjs tui --demo
```

Test the plugin from a local checkout: `/plugin marketplace add ./path/to/while-you-wait` then `/plugin install while-you-wait@while-you-wait`.

## License

[MIT](LICENSE)
