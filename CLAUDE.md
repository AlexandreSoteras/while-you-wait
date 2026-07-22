# while-you-wait — project brief

Claude Code plugin + companion clients that turn an AI agent's thinking time
into useful activities for the developer. This file is the working brief for
contributors (and coding agents): architecture, invariants, and the gotchas
that are not obvious from the code.

## Architecture (one paragraph)

Claude Code lifecycle **hooks** (`hooks/hooks.json` → `hooks/scripts/emit.mjs`)
fire-and-forget events to a lazily-spawned localhost **daemon**
(`src/daemon.mjs`, port 4599/`WYW_PORT`, token-authenticated). The daemon owns
a per-session **state machine** (`src/state.mjs`: `working` / `needs_you` /
`idle`) and is also the **activity host** (`src/host.mjs`): it runs built-in
activities in-process (quiz/info/games), bridges external ones as child
processes over a JSON-lines protocol (`src/session-activity.mjs`), and renders
everything as styled **frames**. Two thin clients display those frames and
send named keys back: the **TUI** (`src/tui.mjs`, SSE in live mode, embedded
host in `--demo`) and the **web client** (`web/index.html`, served by the
daemon, token in the URL fragment via `wyw web`). Activities are written once
and run identically in both; both mirror the same activity instance.

## File map

- `bin/wyw.mjs` — CLI: `tui`, `web`, `start`, `status`, `init`
- `hooks/` — plugin hook config + `emit.mjs` (never blocks, always exit 0;
  spawns the daemon only on CONNECTION failure — any HTTP response means a
  daemon owns the port)
- `src/daemon.mjs` — HTTP API: POST `/api/event`, GET `/api/state` (sessions
  + display labels), GET `/api/activity/stream` (SSE; token via `?token=`),
  POST `/api/activity/key`, GET `/` (web client, no token in page); token
  check is timing-safe
- `src/state.mjs` — session store; `seedSession`/`updateSeed` for discovery;
  demotes hook-driven `working` sessions to idle after 150s of event AND
  transcript silence (hard-killed session would otherwise glow for 2h);
  Notification is mapped by `notification_type` — `idle_prompt` (& other
  informational types) means "turn over" = idle, NOT needs_you; event ring
  buffer served via `/api/state?debug=1` for state debugging
- `src/discovery.mjs` — scans `~/.claude/projects` transcripts (JSONL-parsed,
  newest-entry `cwd`) to seed idle sessions after daemon restarts; freshness
  heuristic: transcript mtime < 20s ⇒ working (only for hook-less sessions)
- `src/titles.mjs` — incremental transcript reader; `custom-title` (/rename)
  beats `ai-title`; LRU-bounded cache
- `src/labels.mjs` — shared chip labels (#N dedup, firstSeenAt-anchored);
  used by the TUI directly and served by `/api/state` for the web client
- `src/i18n.mjs` — UI language (en/fr): `t()` renders host frames + TUI
  chrome + default config; boot order WYW_LANG > `~/.wyw/lang` > OS locale;
  runtime switch via `L` (TUI) / header toggle (web) → POST `/api/lang` →
  `broadcastAll()`; web chrome has its own mirror dictionary in index.html;
  demo tools pin WYW_LANG=en (capture markers are English); key-parity test
- `src/host.mjs` — panes, key routing, pause/trust/reload, SSE broadcast,
  game tick loop, config-mtime auto-reload, orphan-pane cleanup
- `src/activities.mjs` — builds activities from `.claude/wyw.json`; trust
  store `~/.wyw/trust.json` (override `WYW_TRUST_FILE`)
- `src/session-activity.mjs` — external-process bridge, protocol v1,
  `killTree` (taskkill /T on Windows, process-group SIGTERM elsewhere —
  children spawn detached on POSIX), `protocolKey` raw→named mapping,
  line clamping (40 lines × 400 chars), scalar-JSON guard
- `src/deck.mjs` — markdown decks; `- *choice` = graded MC; `normalizeCard`
- `src/games/snake.mjs` — built-in game; 2 chars/cell; colored segment
  lines; receives NAMED keys (`up`/`down`/…, same dialect as the protocol)
- `src/config.mjs` — `.claude/wyw.json` loader; `resolveProjectFile`
  (realpath + case-insensitive containment)
- `src/token.mjs` — daemon shared secret `~/.wyw/daemon-token` (`WYW_TOKEN_FILE`)
- `web/index.html` — browser client (chips, status banner, SSE frames, keys)
- `docs/` — `activities.md` (catalogue: built-in types + shipped examples,
  keys, config), `creating-activities.md` (author guide),
  `activity-protocol.md` (protocol reference), `publishing.md` (go-public
  runbook), `demo.svg` + `demo-web.gif` (generated), `logo.png`. README stays
  light and links here.
- `examples/` — starter config/deck (used by `wyw init`) +
  `custom-activities/`: `echo-activity` (skeleton), `typing-trainer`,
  `diff-review` (live review of agent edits), `repo-chat` (claude -p chat),
  `quiz-from-diff` (LLM MC quiz; costs an API call — kept LAST in configs so
  tab-surfing never auto-launches it)
- `tools/` — demo generation: `demo-daemon.mjs` (isolated daemon, port 4777,
  fake home), `capture-web-frames.mjs` (scripted timeline → HTML frames +
  durations in `.demo-frames/`), `ansi2svg.mjs` (TUI ANSI capture → animated
  SVG)
- `tests/` — node:test, zero deps (52 passing)

## Invariants — do not break

- **Zero runtime dependencies, no build step** (plugins are git-cloned, npm
  install never runs). Node ≥ 18 only.
- **Hooks never block Claude**: short timeouts, always exit 0, daemon spawned
  detached and NEVER from a SessionStart hook (known Claude Code hang).
- **Committed config never executes silently**: custom commands need per-user
  approval, bound to project + command + script-file content hash (a git pull
  that rewrites an approved script revokes trust). The gate lives INSIDE
  `launchCustom` (host.mjs) so every call site — trust key, autoLaunch, error
  restart, reload — re-checks; keep it there. Legacy boolean trust records
  are rejected.
- **Daemon is token-authenticated** on every route except `GET /` (the page
  embeds no token; `wyw web` passes it in the URL fragment). Transcript reads
  confined to `~/.claude`; deck paths realpath-confined to the project.
- **Protocol v1 is a public contract** (`docs/activity-protocol.md`): frames
  are strings / `{t,style}` / arrays of styled segments; keys arrive named
  (`up`, `space`, `enter`, `backspace`, chars); `visible`/`hidden` fire on
  tab switches; `bell` travels in the broadcast frame (TUI beeps). Version
  bumps go through `init.protocol`. The doc must stay EXACTLY true to the
  code — never document an unsent message.
- **Keyboard ownership**: a focused running session activity gets the whole
  keyboard; clients keep only navigation keys (TUI: tab, +, -, ctrl+c).
- Session labels: `/rename` title > ai title > cwd basename; duplicates get
  stable `#N` suffixes (anchored on `firstSeenAt`).

## Dev commands & gotchas

- `npm test` — node:test auto-discovery. **Traps**: it executes any file
  matching `*-test.mjs` and *everything* under `tests/` — never name an
  example `*-test.mjs`, never put fixtures in `tests/` (protocol fixtures
  live in `examples/custom-activities/`).
- `node bin/wyw.mjs tui --demo` — embedded host + 3 titled fake sessions
  (`api-refactor` leads; background sessions never play needs_you so
  auto-follow can't steal the selection). `WYW_DEMO_KEYS="tick:key,…"`
  scripts keystrokes for recordings.
- Flags/env: `--auto-focus` (tmux, opt-in), `--strict-pause`, `WYW_PORT`,
  `WYW_CHAT_CMD` (repo-chat test stub).
- **Stale daemon after code changes**: kill the listener on 4599 (it
  respawns via hooks with fresh code). PowerShell:
  `Stop-Process -Id (Get-NetTCPConnection -LocalPort 4599 -State Listen).OwningProcess -Force`
- Config/deck edits hot-reload via mtime (config) or the `R` key (decks).
- Windows specifics: `shell:true` spawns cmd.exe wrappers → always kill via
  `killTree`; multi-line prompts to `claude -p` go via **stdin** (cmd.exe
  mangles quoted argv); PhpStorm markdown preview caches images aggressively.

## Demo regeneration

- TUI hero (`docs/demo.svg`):
  `WYW_DEMO_KEYS="3:space,5:1,7:2,9:space,11:+,13:+,15:up,17:left,19:+,21:t,21:h,21:e,22:space,22:q,22:u,23:i,23:c,23:k,25:space,25:b,25:r,26:o,26:w,26:n,30:enter,31:space,31:f,32:o,32:x" node src/tui.mjs --demo > frames.raw` (kill after ~38s), then
  `node tools/ansi2svg.mjs frames.raw docs/demo.svg` (strips control chars —
  the TUI bell byte once made the SVG invalid XML; dedups spinner/elapsed-
  seconds noise; clips to the drawn window).
- Web GIF (`docs/demo-web.gif`): `node tools/capture-web-frames.mjs` (from
  repo root; writes `.demo-frames/`), headless-Chrome screenshot each
  `f*.html` at 780x360 (absolute `--screenshot` path + isolated
  `--user-data-dir`), then ffmpeg concat with the durations manifest at
  `fps=50` + palettegen/paletteuse (50 = max honored by browsers: GIF delays
  are centiseconds and anything < 2cs gets clamped to 100ms). Frames are
  sampled on a 50ms grid with exact durations — playback is real time; the
  status bar lives (tool counter) via PostToolUse+PreToolUse event pairs.
  Fake session fleet is styled in the capture template.

## Dev-environment notes

- For dev parity with an installed plugin, point your global
  `~/.claude/settings.json` hooks at your local checkout (absolute path to
  `hooks/scripts/emit.mjs`) — back up your settings first.
- This repo's `.claude/wyw.json` is the dogfooding config (LLM quiz LAST so
  tab-surfing never auto-launches a billed call);
  `.claude/decks/onboarding.md` mirrors `examples/decks/`.

## Status & roadmap

- Feature-complete dual-frontend v1: 52 tests green, adversarial security
  review applied (token auth, content-bound trust, confinement), docs
  complete, demos + logo in place.
- Deferred ideas: protocol resize/persistent-storage/render-coalescing,
  live-review v2 (tool calls via `transcript_path`), SM-2 spaced repetition,
  side-by-side "mirror" demo (TUI + web on the same activity instance).
