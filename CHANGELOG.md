# Changelog

All notable changes to QuadFlow.

## v2.10.2 — 2026-12-18

- RELEASING: nextest for the Rust tests (177811e)
- Check: Rust tests with cargo-nextest (e5ac49b)
- RELEASING: check passes are remembered by tree hash (d881781)
- check-pass: copy the real index so skip-worktree files count as committed (c927331)
- Check: remember passes by the files' tree hash, committed or not (d522b2b)
- Builds: 8 cargo jobs; build.rs no longer recompiles the app crate on every build (bbf399a)
- Release profile: incremental builds for quadflow-core and quadflow-tauri (1e1556b)
- Check: three lanes side by side, remembered passes; rust-lld for every build (84e3d3f)

## v2.10.1 — 2026-12-18

- Plugin index: v2.10.0 plugins (Chess, Music, Railway, Rite 0.4.0, …) (c7aa862)
- Workspaces keep their terminals; quadflow in QuadFlow's terminals; no CLI console flash (93746a1)

## v2.10.0 — 2026-12-18

- Rite: sign rite.exe while agents are running it (6b2e189)
- Release: faster builds, signing built in (13f4b53)
- Pane headers, sidebar rewrite, rich toasts; new optional Chess, Music and Railway plugins (b9679fe)
- README: add note (255de00)
- Rite 0.3.1: DMs between agents are visible (read only); hook counts only own DMs (510e735)
- Plugin index: Rite 0.3.0, Claude Code 1.5.0 (d50267c)

## v2.9.0 — 2026-12-17

- GUI tests: an agent started where rite is on gets its hooks file and a badge (bf6ddac)
- Rite 0.3.0: agents are told about their messages; badges; cleanup (8167b07)
- Claude Code 1.5.0: takes plugin settings with --settings (API 1.13) (1ecfd81)
- Plugin API 1.13: agent launch settings and tile badges (357f6fb)
- Rite: one toast per message (cea4191)
- Rite 0.2.0: redesigned tile (UX review) (d31fca3)
- Plugin index: Rite 0.1.0, Claude Code 1.4.0, Agent Chat 0.6.0 (4dcd256)
- plugin-build: pack the folders terminalEnvironment puts on PATH (2408d7b)

## v2.8.0 — 2026-12-17

- Rite plugin: a signing build signs an already-built rite instead of skipping it (fc5f3a8)
- Rite plugin: agent chat on Bob's rite (optional) (501725f)
- Plugins can put their programs on terminals' PATH (plugin API 1.12) (ce2fe94)
- Agent Chat: find a shown page from its follow-up command lines alone (f326311)
- Agent Chat: one scrollbar, no stray strip, tables that fit don't scroll (631060a)
- Agent Chat: pinned pages and composer drafts survive a project switch (219cf0a)
- GUI tests: Agent Chat's app-wide page store; show from a worktree and outside any project (7eba9ad)
- Agent Chat 0.6.0: one app-wide page store; show commands work from any folder (a778ddf)
- CLI: a git worktree of a project resolves to that project (1d1f391)
- Plugin index: Agent Chat 0.5.0 (dc9bb8c)

## v2.7.0 — 2026-12-17

- GUI tests: Agent Chat picture-in-picture pins (5cc5f51)
- Agent Chat docs: pinned pages float over the chat; data-qf-pip; agents unpin dashboards (4a78e64)
- Agent Chat: pinned pages as picture-in-picture over the chat (64f7c45)
- Agent Chat: pins know who pinned them and where they show (7605993)
- GUI tests: Agent Chat live pages, pop-out, pins and galleries (d1b1b2c)
- Agent Chat: pop out and pin pages; a gallery of pages, images and links (72ae54a)
- Agent Chat: live pages (`show update`, `show data`) and one live-data convention for the kit (e796456)
- Agent Chat: a step-by-step page with no saved answer starts at step 1 (eebfc06)
- Agent Chat docs: warnings, snapshots, steps and qf-question (00db4c1)
- Agent Chat: a standing test set of messy agent pages, checked in the real chat (9733682)
- Agent Chat: 👍 / 👎 and a note on shown pages, kept by QuadFlow for review (9aea472)
- Agent Chat: check every shown page; `show snapshot` renders it like the chat; `show feedback` (f6ee613)
- Agent Chat pages: a header, step-by-step forms and qf-question by default (657c1c4)
- Agent Chat: page forms look right with long options, inline code and after submit (cc04996)
- Agent Chat: short show docs in the agent context; `quadflow show kit` prints the reference and example pages (9f1be13)
- Agent Chat: `show answer --wait` stops when the shell that ran it is gone (5c83625)
- Agent Chat docs: styled forms and the page components (cf75f2d)
- Agent Chat: clear post-submit confirmation; "Tell the agent" after a stopped wait (ce9135b)
- Agent Chat: styled forms and a component kit for `quadflow show` pages (961059f)
- Agent Chat: `show answer` is not a page; find a page by its Id line alone (a203391)
- GUI harness: Agent Chat page answers end to end (e60f1a5)
- Shell: attention announcements end with their item (77596e9)
- Agent Chat 0.5.0: answers to `quadflow show` pages (750e901)
- Shell: project attention badge in the sidebar and a "Go there" toast (2674349)
- Project attention items and fs projectRoot (plugin API 1.11) (0ba8a82)
- Plugin index: Snitch 1.1.0 (1c963b8)

## v2.6.0 — 2026-12-16

- Snitch: HTML reports (styled view in a sandboxed frame, paired with the Markdown twin) (ebaf948)
- Snitch: reports open on their own screen (Markdown document with outline, SARIF findings screen) (25df0d0)
- Snitch: redesigned tile (cards, collapsible sections, two columns when wide, no overflow) (b07d95e)
- Snitch 1.1.0: per-skill view, run anything with a focus, running audits, report staleness, SARIF, verify fixes (9e35183)
- Snitch: model for SARIF findings, project suggestions, runs, staleness, changelog, .gitignore (01b5290)
- Per-skill switches for plugin skills (plugin API 1.10) (2a6f14e)
- Plugin index: Agent Chat 0.4.1 (2a570ad)
- Agent Chat: test follows the new image message (9eea55e)
- Agent Chat: images inside a page are fine; only a page that just displays an image is pointed at the reply (65ee696)
- Agent Chat 0.4.1: existing images go in the reply, not through `quadflow show` (4b05ac5)
- Plugin index: v2.5.0 plugins (Snitch 1.0.0, Agent Chat 0.4.0, data plugins 1.1.0, Claude Code 1.3.0) (0b9c08c)

## v2.5.0 — 2026-12-16

- Agent Chat 0.4.0 (e3460eb)
- Snitch plugin: Snitch's Agent Skills in four switchable groups, launch buttons, report viewer (e39a825)
- Agent skills from a pinned outside source; plugins flip their own context modules (API 1.9) (a38e1a7)
- Agent skills: test whole skill folders (references/, scripts/); document multi-module plugins (c8dc7b9)
- Plugin index: claude-code description (f3854cb)
- Plugins: skills move into the plugins of their features (207a5a3)
- Agent context: one switch per feature puts its doc and its skills in place (0c187ce)
- Agent context: no base module; the managed block holds only the modules turned on (d433684)
- Agent Chat: the live reader recovers from a read that never answers or fails; catches up when the window is shown (4cf6a72)
- Agent Chat: clear text left in the CLI's input box before sending; "No" ends a model switch (b35f7e7)
- Agent Chat: the model pill follows /model at once (86f1b57)
- Agent Chat: show Claude Code's confirmation dialogs (Switch model?) as a card (fdfba1b)

## v2.4.1 — 2026-12-16

- Restored agent terminals stay waiting for Resume across a project switch (40d9ef5)
- Plugin index: agent-chat 0.3.3, token-spend 0.3.0 (b50d6e7)

## v2.4.0 — 2026-12-16

- Agent Chat 0.3.3; lockfile: plugin-api 1.7.0, token-spend 0.3.0 (32fefcb)
- Agent Chat: Resume session card in place of the composer; shell command timeout clock (a5cd31c)
- Plugin API 1.7: terminal views can offer resuming the agent themselves (ebf5895)
- Token Spend 0.3.0: saved git-reckon history and a fuller Output view (e2677e9)
- Resume overlay covers a terminal's plugin view too (b5523b3)
- Agent Chat: show each subagent's model (the one it ran on) as a badge (182d393)
- Agent Chat: stopped commands and idle teammates no longer show as running (e606a4f)
- Agent Chat: compaction summary folds into the "Conversation compacted" notice (fc36732)
- Plugin index: agent-chat 0.3.2, claude-code 1.2.0, codex 1.1.0, token-spend 0.2.0 (bddb374)

## v2.3.0 — 2026-12-15

- Agent Chat: show a ! command started with Run as running until its output arrives (282f8fb)
- Agent Chat: `! command` lines as a command card with Copy and Run (13ef4ad)
- Agent Chat: Run button on `! command` lines (abbe91f)
- package-lock: plugin API 1.6.0, plugin versions, token-spend (dcd7321)
- Agent Chat 0.3.2: Artifacts panel; scroll stays where you put it (6466407)
- Token Spend plugin: monthly token use and cost of every coding agent (f6ce26a)
- Claude Code: run the usage check from the home folder (9ba15de)
- History panel: named, searchable agent sessions; plugin API 1.6 sessionInfo hook (34e1538)
- Agent Chat: show teammates (agent teams) as running agents (26a2afd)
- Pop-out terminals show their plugin view (Agent Chat) and its switcher (b8e3649)
- Agent Chat: a command that only mentions quadflow show is not a shown page (70fc2e9)
- Agent Chat: show Claude Code's spinner word and token count while it works (a870ac2)
- Agent Chat: background commands that finish mid-turn no longer stay "running" (95b17b1)
- Agent Chat: stick to the bottom again when scrolled back down (3548805)
- Agent Chat: a small scroll up no longer snaps back to the bottom (8bdeaff)
- Plugin index: agent-chat 0.3.1 (7adfcde)
- Agent Chat 0.3.1 (1cf7e0a)
- CLI: put back the quadflow shims an app update removed (7e400a9)
- Agent Chat: recognize quadflow show run through quadflow-tauri.exe (d323814)
- Agent Chat: answered questions show just the answer, options behind a toggle (74691f1)
- Agent Chat: questions with previews answerable from the chat (69bc147)
- Agent Chat: answer AskUserQuestion from the chat again (read from the screen) (a082b7e)
- Plugin index: agent-chat 0.3.0, claude-code 1.1.2, codex 1.0.2 (fff71a9)

## v2.2.0 — 2026-12-15

- Agent Chat 0.3.0: timeline — turn folds, rewind / edit & resend, find, minimap, header, task cards (9348895)
- All-projects context modules: user-wide agent instruction files (18589e8)
- Native file drops onto tiles: ui.onFileDrop (plugin API 1.5), paths typed into terminals (8d50a1e)
- Agent Chat: composer card + dock — @ / menus, mode/model pills, context ring, one send button, editable queue, OS file drops (998570d)
- Agent Chat: answer approvals, plan approval and questions from the chat (769aeea)
- Agent Chat: subagent rows, agents strip, agent view, talk to a subagent (f431a1e)
- Agent Chat: composer card + dock (WIP) (576cb5f)
- Lockfile: claude-code 1.1.1 (31d67af)
- Agent Chat 0.2.0: `quadflow show` pages inline in the chat (38a9900)
- agent-chat: mirror Claude Code's whole input queue (popAll from ↑, dequeue takes the real head) — no stuck Queued bubbles (3f22dd3)
- quadflow screenshot: capture the running QuadFlow window (or one tile) from the CLI (55159ab)
- agent-chat: image gallery + viewer (arrows, counter), queued messages (Queued bar, bubbles where Claude read them) (a08d0d7)
- Context meter: current Claude models (1M windows) in the catalog; claude-code 1.1.1 uses the session's real model, never a window smaller than what's used, reads only the tail (6616bc5)
- agent-chat: real-size images (composer previews no longer shrink chat images), Image size setting (06da4ff)
- Agent Chat: Markdown styling, special message kinds, session header, appearance settings (f226146)
- agent-chat: file paths, virtualized list, jump to latest, optimistic images, session browser (0cba0e6)
- Settings + CLI switch "Trust first-party dev plugins" (plugins.devTrusted) (2e23fb9)
- agent-chat: attach composer images like a drag-and-drop (pasted path → [Image #N]) (ea43b77)
- agent-chat: submit after the TUI settles (+ one retry), lock Stop after one Esc (a28b1f7)
- Agents: re-link a terminal when its agent process continues in another session (ecc752a)
- agent-chat: subagent threads for Claude Code (441ccf9)
- agent-chat: provider registry, Codex rollouts, follow Claude /clear and /resume (3fcf7a7)
- agent-chat: richer rendering (work groups, tool cards, highlighting, diffs, subagent threads) (d4828bf)
- agent-chat: composer, working indicator + Stop, image attachments, approval prompts (5a5ea1e)
- agent-chat 0.1.0: agent session as a chat in terminal tiles (read-only, Claude Code) (9262cb9)

## v2.1.0 — 2026-12-15

- Plugin API 1.5: incremental file reads, agent session files, terminal views (de2aad5)
- Plugin index: code-quality 1.1.0 (aec4740)
- Plugin index: Code Quality description (92c12a9)
- Code Quality 1.1.0: tokei sidecar, source/config/docs split, "Built with" stack (3f55564)
- Terminals: keep scrollback across project switches; copy joins TUI-wrapped lines (02872d4)
- Changelog: 2.0.1 notes (cd7681e)

## v2.0.1 — 2026-10-24

### Plugin changes apply live

Installing, updating, rolling back, uninstalling, enabling or disabling a plugin now takes effect right away — no restart. This works from Settings → Plugins and from `quadflow plugins …` in a terminal.

- Only the changed plugin reloads. Its open tiles and toolbar widgets switch to the new code and keep their state, and its background process restarts.
- A notice confirms the change ("Updated Usage Monitor to 1.1.0"). If new code fails to load, the notice offers **Restart QuadFlow**.
- A tile whose plugin was uninstalled now says "not installed" instead of "Tool configuration not found".

### Bundled plugin updates

These shipped as plugin updates after 2.0.0 and are now included in the installer:

- **Usage Monitor 1.1.0**: shows every usage limit (the 5-hour session, weekly, per-model weekly), with a customizable toolbar mini view.
- **Claude Code 1.1.0**: reads all of Claude's usage limits with reset times, and ships a new `/plugin-dev` skill for building QuadFlow plugins.
- **Codex 1.0.1**: reports every rate limit that has data.

### Fixes

- `quadflow import-v1 --help` now says it brings over your project list. It doesn't import settings.

### Downloads

| Platform | File |
| --- | --- |
| Windows (x64) | `QuadFlow_2.0.1_x64-setup.exe` (code-signed) |

Installed copies of 2.0 update automatically.

## v2.0.0 — 2026-10-23

QuadFlow 2.0 is the first open-source release: a rebuild of QuadFlow as a small core plus plugins, under the AGPL-3.0. No account, no license key, no sign-in — download it and go.

### Highlights

- **Open source.** The app, every first-party plugin and the plugin SDKs are in this repository under AGPL-3.0-only.
- **No account required.** Licensing, login and account features are gone. Project data stays in your projects; app state stays on your machine.
- **Everything is a plugin.** Ideas, Issues, Plans, Projects, Scripts, Ship, Missions, Chat, GitHub, Editor, Web Preview, TUI Tool, Code Quality, Usage Monitor and External Apps are now plugins — and so are the agent integrations, Claude Code and Codex.
- **A plugin system for everyone.** Plugins contribute tiles, toolbar items, commands, palette results, settings pages, `quadflow` CLI subcommands, agent context docs, agent providers and optional sidecar processes, behind permissions you approve. Third-party plugins run sandboxed. Start one with `npm create quadflow-plugin` — see [Writing plugins](https://github.com/HardHeadHackerHead/QuadFlow/tree/main/docs/plugins).
- **Plugin sources.** Install plugins from any git repository that publishes a plugin index (Settings → Plugins → Sources). QuadFlow checks sources for updates and verifies every download's checksum.
- **One data layer.** The GUI, the `quadflow` CLI and plugins read and write the same data through one Rust core. When an agent runs `quadflow issues status ORB-3 done`, the board updates live.

### What's new

- **Agents as providers.** Launch, resume, models, effort and approval modes, session history and the context-window meter are declared by each provider plugin, so new agents can be added without changing the app.
- **Optional plugins** you install when you want them: Semantic Search (search past agent sessions, runs locally), Local Titles (local LLM terminal titles), YouTube Live, YouTube Shorts and OBS Tracker (Windows). Discord Bot is included as an experimental preview.
- **First-run onboarding** and guidance for empty workspaces.
- **Light theme** that works across the whole app, plugins included.
- **macOS shortcuts** use ⌘ (palette, sidebar, close), and the on-screen hints follow.
- **`quadflow` CLI**: every command supports `--json` with stable exit codes; `quadflow docs` prints reference docs for agents; `quadflow context` manages the QuadFlow section of `CLAUDE.md` / `AGENTS.md`.

### Fixes

- Copying text from a terminal no longer inserts a line break at every wrap point.
- Many smaller fixes from a full click-through of the app (Settings closes on Escape, flyouts restore correctly, workspace layouts survive restarts, and more).

### Upgrading from QuadFlow 1.x

- The installer upgrades an existing 1.x install in place. If it offers to uninstall the old version, accept — but **leave "Delete the application data" unchecked**: the import below needs it.
- On first start, QuadFlow offers to **bring over your project list** from 1.x (also later from Settings → Advanced, or `quadflow import-v1`).
- Settings start at their defaults.
- Project data from 1.x can't be read by 2.0. When you open such a project, its old `.quadflow/` folder is moved to `.quadflow-v1-backup/` (never deleted) and a fresh one is created.

### Downloads

| Platform | File |
| --- | --- |
| Windows (x64) | `QuadFlow_2.0.0_x64-setup.exe` (code-signed) |

macOS and Linux builds will follow in a later release; until then you can [build from source](https://github.com/HardHeadHackerHead/QuadFlow#build-from-source).

Installed copies update automatically from this release onward.
