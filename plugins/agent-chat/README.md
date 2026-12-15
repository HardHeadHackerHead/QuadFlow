# Agent Chat

See the agent session running in a terminal as a chat — Markdown, tool calls, diffs and images —
instead of the CLI or side by side with it. You keep talking to the agent in the terminal; the chat
follows the session live.

Optional plugin (install from Settings → Plugins). Needs QuadFlow 2.1 (plugin API 1.5).

## Use

An agent terminal gets view buttons in its tile toolbar: **Terminal**, **Chat** and **Side by
side** (drag the divider to resize). The choice is saved with the terminal.

The chat shows:

- your prompts (with pasted images) and slash commands with their output,
- the agent's replies as Markdown, and its thinking (collapsed),
- every tool call as a row with its status; expand it for the command, input, output and, for
  edits, the diff. Images a tool returned (screenshots) stay visible,
- "Conversation compacted" and API errors,
- what you did not type as compact rows instead of your own bubbles: background task
  notifications, messages from other Claude sessions, `!` shell runs, `#` memory notes, interrupts,
- a header with the session title, the model and the context used by the latest request.

## Settings

Settings → Plugins → Agent Chat (applied live): color theme (Studio, QuadFlow's own colors,
Midnight, Paper, High contrast; each follows QuadFlow's light/dark mode), accent color, font and
code font (system / installed fonts, or a custom font-family list), font sizes, line height,
density, content width (readable column or full width), user message style, thinking
(collapsed / expanded / hidden), timestamps, tool calls (grouped / expanded / compact), code colors
and syntax highlighting.

Supports **Claude Code** and **Codex** sessions. Claude Code subagents (Agent / Task calls) show
as nested threads under their call. After `/clear` or `/resume` in Claude Code the chat follows
the agent into its new session.

## How it works

The view gets its terminal from `instance.state.terminal` (`contributes.terminalViews`), finds the
session's transcript with `agents.sessionFile`, shows the last ~1.5 MB (`fs.tail`) and then reads
only the lines Claude appends (`fs.watch` + `fs.readRange` from the last offset). Older history
loads in pages on demand, so a session file of hundreds of MB is never read whole. The transcript
format is each agent's internal one (parsers per provider in `src/providers/`): unknown records are
skipped rather than shown wrong. Claude Code's `/clear` / `/resume` are followed through its
per-process registry (`~/.claude/sessions/<pid>.json`), so several Claude terminals in one folder
never mix up.

## Permissions

| Permission | Why |
| --- | --- |
| `agents:read` | find the transcript file of the terminal's session |
| `fs:read:home` | read it (`~/.claude/projects/…`) |

## Develop

```bash
npm run build      # dist/
npm test           # transcript parser
npm run dev        # rebuild on save (with `quadflow plugins dev add .`)
```
