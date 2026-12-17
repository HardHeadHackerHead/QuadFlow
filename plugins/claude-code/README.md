# Claude Code

Run Anthropic's [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI as a QuadFlow agent.

*Bundled with QuadFlow.*

This plugin is an **agent provider**: it tells QuadFlow how to find, launch, resume and observe
the `claude` CLI, and adds a project config tile, a permissions page and a rewind view. Most of it
is declarative (`contributes.agentProvider` in the manifest, interpreted by the core); the module
in `src/` only implements the parts that need code.

![Agent launch dialog with Claude Code selected](../../docs/images/plugins/claude-code.png)

## Requirements

- Claude Code installed and on `PATH` (or in one of its standard install locations):
  `npm install -g @anthropic-ai/claude-code`
- Logged in once in a terminal (`claude`), so it can run without an interactive sign-in.

QuadFlow detects the CLI with `claude --version` and checks `~/.claude/local/`, `~/.local/bin/`
and the npm/Homebrew global bin directories.

## Features

- **Launch and resume** from the AI Agent dialog, with model, reasoning effort and approval mode.
- **Session tracking**: QuadFlow assigns the session id up front (`--session-id`), so every
  terminal maps to its transcript and can be resumed later (`--resume`).
- **Context meter**: context-window usage of the running session, estimated from the transcript.
- **Usage limits**: account rate-limit windows, shown by the [Usage Monitor](../usage-monitor/README.md).
- **Session titles** from Claude Code's own session titles.
- **Attention detection**: QuadFlow flags the terminal when Claude waits for input.
- **QuadFlow skills**: Claude Code reads skills from `.claude/skills/`. The skills of the QuadFlow
  features turned on for the project (Settings → Context Modules, `quadflow context enable <id>`),
  such as `/issue-to-prompt` from Issues or `/setup-ship` from Ship, are written there and removed
  again when the feature is turned off; features on for all projects go to `~/.claude/skills/`.
  The skills belong to their feature's plugin; QuadFlow records what it wrote
  (`.claude/skills/.quadflow-skills.json`) and never touches your own skills or ones you edited.
  While any feature is on, `.claude/settings.local.json` gets the one rule `Bash(quadflow:*)`.
- **Missions scoping**: for a Missions agent, writes a `PreToolUse` hook into its worktree that
  blocks writes outside the agent's assigned files (and all writes by a coordinator).

## What the provider spec declares

| Field | Value |
|---|---|
| Launch | `claude` with `--model {model}`, `--effort {effort}` (`low` … `max`, default `high`) |
| Approval modes | default · plan (`--permission-mode plan`) · accept-edits · auto · bypass (`--dangerously-skip-permissions`) |
| Resume | `--resume {sessionId}`; new sessions get `--session-id {sessionId}` |
| One-shot | `claude -p`, prompt on stdin |
| Models | catalog key `claude-code` in `catalog/models.json` |
| Sessions | `~/.claude/projects/<cwd, non-alphanumerics as ->/*.jsonl` |
| Context file | `CLAUDE.md` (QuadFlow writes enabled context modules into its managed region) |
| Skills | `.claude/skills` in the project, `{home}/.claude/skills` for all-projects modules |
| CLI permission | `Bash(quadflow:*)` in `.claude/settings.local.json` › `permissions.allow` while a module is on; `Bash(<program>:*)` for each program a plugin puts on the terminals' PATH (`terminalEnvironment.programs`, e.g. `rite`) while that plugin's module is on (API 1.12) |
| Hooks | `usage`, `contextUsage`, `sessionTitle`, `sessionInfo`, `prepareWorktree` |

The `usage` hook runs `claude` in a hidden 120x100 terminal, types `/usage`, replays the terminal
output onto a small virtual screen (`src/screen.ts`, so partial TUI redraws and ConPTY's cursor
moves land where the user would see them) and reads every rate-limit window off the panel: the
5-hour session, the weekly limit for all models, each model-specific weekly limit (for example
"Current week (Opus)") and any other `NN% used` bar such as extra usage. Each window keeps
Claude's own reset text and, when it is unambiguous, the reset time. Then it exits; no prompt is
sent.

## Usage

| Contribution | How to open | What it does |
|---|---|---|
| Tile **Claude Config** | Tools menu, pane or flyout (needs a project) | Tabs: instructions (`CLAUDE.md`), env (`.claude/settings.local.json` env vars), skills, sessions with rewind points, permissions |
| Settings page **Claude Code** | Settings → Claude Code | Toggle allow/deny rules in the project's `.claude/settings.local.json` from a catalog (QuadFlow CLI, git, build tools, …) |
| Command **Claude: Show rewind points** | Palette, when the active terminal runs Claude Code | Lists one point per prompt with the edits that followed; *Rewind here* drives Claude's `/rewind` in that terminal |

## Permissions

| Permission | Why |
|---|---|
| `agents:read` | Read the model catalog for the context-window size |
| `fs:read:home` | Read session transcripts under `~/.claude/projects/` |
| `fs:write:project` | Edit `CLAUDE.md` and `.claude/` in the project and in mission worktrees |
| `terminal:spawn` | Run `claude /usage` in a hidden terminal |
| `terminal:io` | Drive `/rewind` in a running Claude terminal |

## Data

Nothing of its own: it reads Claude Code's transcripts in `~/.claude/projects/` and edits the
project's `CLAUDE.md` and `.claude/` files. What goes into `CLAUDE.md`, `.claude/skills/` and the
`quadflow` permission rule is decided by the context modules turned on (core, not this plugin).

## Development

```bash
cd plugins/claude-code
npm run build        # quadflow-plugin build → dist/
npm test             # node --test: virtual screen + /usage parsing against real captures
```

```
src/index.tsx          definePlugin: tile, settings page, command, provider hooks
src/hooks.ts           contextUsage, sessionTitle, prepareWorktree (scope hook source)
src/usage.ts           `usage` hook: drive `claude /usage` in a hidden terminal
src/screen.ts          pure: replay raw PTY output onto a virtual screen
src/usageParse.ts      pure: windows, reset times and plan from the `/usage` panel
test/fixtures/         sanitized raw ConPTY captures (JSON) of `/usage` (claude 2.1.296)
src/session.ts         pure JSONL parsing: context estimate, rewind points, titles
src/ConfigTile.tsx     Claude Config tile; PermissionsPage.tsx, RewindView.tsx
assets/claude-template the `.claude/` scaffold (skills + settings.local.json)
```

To write a provider for another agent CLI, read
[docs/plugins/agent-providers.md](../../docs/plugins/agent-providers.md); [Codex](../codex/README.md)
is the smaller example (hooks only, no UI).

## License

AGPL-3.0-only, part of QuadFlow.
