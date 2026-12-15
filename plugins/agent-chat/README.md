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
- "Conversation compacted" and API errors.

Phase 1 is read-only and supports **Claude Code** sessions.

## How it works

The view gets its terminal from `instance.state.terminal` (`contributes.terminalViews`), finds the
session's transcript with `agents.sessionFile`, shows the last ~1.5 MB (`fs.tail`) and then reads
only the lines Claude appends (`fs.watch` + `fs.readRange` from the last offset). Older history
loads in pages on demand, so a session file of hundreds of MB is never read whole. The transcript
format is Claude Code's internal one: unknown records are skipped rather than shown wrong.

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
