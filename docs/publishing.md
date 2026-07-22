# Publishing checklist

Everything needed to take while-you-wait public. Nothing here runs
automatically — each step is a deliberate action.

## 1. GitHub (the repo is the plugin)

**The public repo starts with a FRESH history** — the development history
stays private. Publish the current tree as a single clean release commit on
an orphan branch; the local development branch keeps the full history:

```bash
git checkout --orphan public
git add -A
git commit -m "while-you-wait v0.1.0 — initial public release"
gh repo create while-you-wait --public --description "Turn your AI agent's thinking time into your time — Claude Code plugin + terminal companion."
git push -u origin public:main
git checkout main    # back to the full-history local branch
gh repo edit --add-topic claude-code,claude-code-plugin,ai-agents,developer-tools,tui,productivity
```

(Future work continues on local `main`; publish updates by fast-forwarding
the `public` branch onto the current tree the same way, or switch to
developing directly on the public history from this point on.)

Before that first commit, update CLAUDE.md: drop the "Not published yet"
sentence and the machine-specific dev-notes section (global hooks path,
settings backup) — they are true only on the owner's machine.

Post-push sanity: README renders with `docs/demo.svg` animating; install
works from the public repo:

```
/plugin marketplace add AlexandreSoteras/while-you-wait
/plugin install while-you-wait@while-you-wait
```

## 2. npm (enables `npx while-you-wait` and reserves the name)

The name `while-you-wait` was verified available. One-time setup: account on
npmjs.com, then `npm login`.

```bash
npm pack --dry-run   # inspect exactly what ships (bin, src, hooks, docs, examples)
npm publish          # prepublishOnly runs the test suite first
```

After publishing, verify: `npx while-you-wait@latest help`.

Versioning: bump with `npm version patch|minor` (updates package.json and
tags); keep `plugin.json` `version` in sync manually.

## 3. Community marketplace (claude-plugins-community)

Submission form: <https://platform.claude.com/plugins/submit> (individual
authors). Review = automated validation + safety screening; approved plugins
are pinned to a commit SHA, so submit only after a stable tag.

Pre-submission checklist (all currently true — re-verify before submitting):

- [ ] `.claude-plugin/plugin.json` — name, description, version, license, repository
- [ ] `.claude-plugin/marketplace.json` — self-hosted install path works
- [ ] Hooks never block or fail loud (`emit.mjs` always exits 0, short timeouts)
- [ ] No network calls except localhost daemon (token-authenticated); no telemetry
- [ ] Custom-command execution is consent-gated and content-bound (see README security model)
- [ ] LICENSE (MIT) present; README documents install, keys, options, security
- [ ] `npm test` green on a clean clone (Windows + POSIX)
- [ ] `wyw web` opens, shows sessions, and mirrors the TUI’s activity state

Safety-screening talking points, should a reviewer ask: committed config
cannot execute without per-user approval; approval is revoked when the
approved script's content changes; the daemon requires a per-user token and
confines transcript reads to `~/.claude`; deck paths are realpath-confined
to the project.

## 4. Announcement notes (optional)

The one-sentence pitch: *"Your agent is working — while-you-wait turns that
wait into live review of its edits, a second-Claude repo chat, or your
team’s onboarding quizzes — in a terminal split or in your browser, same activities."* Good demo order for a
video: `wyw tui --demo`, then a real session with Live review while Claude
edits.
