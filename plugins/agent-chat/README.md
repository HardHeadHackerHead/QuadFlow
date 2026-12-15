# Agent Chat

See the agent session running in a terminal as a chat — Markdown, tool calls, diffs and images —
instead of the CLI or side by side with it, and talk to the agent from the chat. Opened on its own,
it browses the project's past sessions and resumes them.

Optional plugin (install from Settings → Plugins). Needs QuadFlow 2.1 (plugin API 1.5). Supports
**Claude Code** and **Codex** sessions.

## Use

### In a terminal (terminal view)

An agent terminal gets view buttons in its tile toolbar: **Terminal**, **Chat** and **Side by
side** (drag the divider to resize). The choice is saved with the terminal.

The chat shows:

- your prompts (with pasted images) and slash commands with their output,
- the agent's replies as Markdown (syntax-highlighted code, tables, task lists), and its thinking
  (collapsed),
- tool calls: consecutive calls collapse into one "work" row ("Read 4 files · Ran 3 commands");
  expand a call for its command, input, output and, for edits, the diff with line numbers. Todo
  lists, plans (ExitPlanMode) and questions (AskUserQuestion) show as cards. Images a tool
  returned (screenshots) stay visible,
- Claude Code subagents (Agent / Task calls) as nested threads under their call,
- "Conversation compacted", API errors, and a notice when Claude Code continued in another
  session after `/clear` or `/resume` (the chat follows it there),
- what you did not type as compact rows instead of your own bubbles: background task
  notifications, messages from other Claude sessions, `!` shell runs, `#` memory notes, interrupts,
- a header with the session title, the model and the context used by the latest request.

**File paths** in replies are live: `src/foo.ts` / `src/foo.ts:42` in inline code and links to
files open in QuadFlow's **Editor** (files outside the project, or without the Editor plugin, are
shown in the file manager). Images the agent names — `![](out/shot.png)`, or a path alone on its
line like `out/shot.png` — show inline as thumbnails (loaded when scrolled into view, up to 10 MB;
click for full size). Paths resolve against the agent's directory; only files inside the project or
your home folder are read, anything else stays text.

**Talk to the agent** from the composer at the bottom: Enter sends, Shift+Enter is a new line,
`/` commands and `!` / `#` prefixes work as in the terminal. The text is typed into the terminal
exactly as if you typed it there. Paste or drop images to attach them (saved in the project's
`.quadflow/local` folder for a day; they show at once, greyed out, until the agent has the
message). Above the composer:

- **Working… / Stop**: the agent is busy; Stop presses Esc in the terminal.
- **Approval prompts**: when Claude Code asks to run a command or edit a file, the question and its
  options appear as a card; a button presses that option in the terminal.

Long sessions stay fast: only the rows near the viewport are rendered, the first view is the last
~1.5 MB of the transcript and **Load earlier messages** pages in older history. While you read
further up, new messages do not move the view; **Jump to latest** (with the number of new items)
returns to the bottom.

### On its own (session browser)

Open **Agent Chat** from the Tools menu: it lists the recent Claude Code and Codex sessions of the
current project, newest first, with their title (Claude Code's session title, else the first
prompt), age and size. Pick one to read it as a chat (read-only; it still follows the file if the
session is running). **Resume in terminal** starts the agent resuming that session in a new
terminal. The picked session is remembered with the tile.

## Settings

Settings → Plugins → Agent Chat (applied live): color theme (Studio, QuadFlow's own colors,
Midnight, Paper, High contrast; each follows QuadFlow's light/dark mode), accent color, font and
code font (system / installed fonts, or a custom font-family list), font sizes, line height,
density, content width (readable column or full width), user message style, thinking
(collapsed / expanded / hidden), timestamps, tool calls (grouped / expanded / compact), code colors
and syntax highlighting.

## How it works

The terminal view gets its terminal from `instance.state.terminal` (`contributes.terminalViews`),
finds the session's transcript with `agents.sessionFile`, shows the last ~1.5 MB (`fs.tail`) and
then reads only the lines the agent appends (`fs.watch` + `fs.readRange` from the last offset).
Older history loads in pages on demand, so a session file of hundreds of MB is never read whole.
The transcript format is each agent's internal one (parsers per provider in `src/providers/`):
unknown records are skipped rather than shown wrong. Claude Code's `/clear` / `/resume` are
followed through its per-process registry (`~/.claude/sessions/<pid>.json`), so several Claude
terminals in one folder never mix up. Subagent transcripts (`<session>/subagents/agent-*.jsonl`)
are followed beside the session.

The composer writes to the terminal (`terminals.write`): single-line text as typed, multi-line
text as one bracketed paste, then Enter (`src/interaction/input.ts`); if the message does not
reach the transcript, Enter is pressed once more. The working state and approval prompts are read
from the terminal's screen (`src/interaction/`).

The session browser finds the session folders with `agents.sessionRoots()` and lists them through
the home scope: Claude Code keeps `~/.claude/projects/<project path, non-alphanumerics as
"-">/<session id>.jsonl`; Codex keeps `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, matched to
the project by the `cwd` of its first record. Only a few KB of each file are read for the list.

The message list is virtualized (`src/rows/ChatList.tsx`): rows are measured with a
ResizeObserver, rows out of view are replaced by spacers, and the list keeps the first visible row
in place when anything above it changes height (or sticks to the bottom while the bottom is in
view).

## Permissions

| Permission | Why |
| --- | --- |
| `agents:read` | find the terminal's session transcript (`agents.sessionFile`) and where sessions are kept (`agents.sessionRoots`) |
| `fs:read:home` | read transcripts (`~/.claude/…`, `~/.codex/…`) and images / files in the home folder named in messages |
| `fs:read:project` | show images and open files of the project named in messages |
| `terminal:io` | type messages, Stop and approval answers into the agent's terminal; read its screen for the working state and prompts |
| `agents:launch` | **Resume in terminal** in the session browser |

Attached images are written to the plugin's own project folder (`projectPluginLocal`), which needs
no permission. Opening files uses the Editor plugin's `editor/open` command.

## Develop

```bash
npm run build      # dist/
npm test           # parsers, rendering helpers, input encoding, paths, session browser
npm run dev        # rebuild on save (with `quadflow plugins dev add .`)
```
