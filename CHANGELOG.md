# Changelog

All notable changes to QuadFlow.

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
