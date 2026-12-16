# Approvals and questions (`src/approvals/`)

The chat cannot talk to the agent's API: it reads the transcript and types into the real CLI. So
every answer is "find out the CLI is waiting, then press the keys the CLI's dialog expects".

| File | What |
|---|---|
| `ApprovalDock.tsx` | `ApprovalDock({ ctx, terminalId, transcript, cwd? })` — the dock slot; `useApprovals` + `ApprovalDockView` for hosts that need to know whether it is in use |
| `PermissionPanel.tsx` | tool permission and plan approval card |
| `AskPanel.tsx` | AskUserQuestion card |
| `pending.ts` | the tool call the agent waits on (transcript) |
| `options.ts` | option roles (allow / always / deny / deny with feedback / text field), card subject |
| `ask.ts` | question model, "is the dialog on screen" checks |
| `keys.ts` | answers → key sequences (`Step[]`) |
| `driver.ts` | plays a `Step[]` into the terminal |
| `status.ts`, `processStatus.ts` | Claude Code's process status file |

## When is a card shown

- **Permission**: `interaction/prompt.ts` finds a dialog on the replayed screen (question line
  "Do you want …? / Would you like …? / Allow …?", options `1.`, `2.` … the first starting with
  "Yes", up to 8 content lines between question and options, at most 3 hint lines below) AND the
  transcript has a tool call without its result in the current turn, or Claude Code's process
  status is `waiting`.
- **Plan approval**: the same screen prompt while an `ExitPlanMode` call is pending.
- **Titled confirmation** (`form: 'dialog'`): a dialog whose heading is the question, e.g.
  "Switch model?" after `/model sonnet` with a cached conversation (2.1.321). Shown whenever it is
  on screen (no tool call is involved): a rule, the heading ending in `?`, body lines, options
  from "Yes", nothing after them but hints. The card shows the body; a digit picks, Esc cancels.
- **Question**: read from the screen. Claude Code 2.1.3xx writes the `AskUserQuestion` call to
  the transcript only together with its answer (measured: dialog open at 07:50:12, process status
  `waiting "input needed"`; call + result appended at 07:50:21), so while the dialog is open the
  transcript has nothing. `ask.ts` `parseAskScreen` reads the dialog from the screen model while
  the process status is `waiting` (or unknown): tab bar (the highlighted tab = the one shown, via
  `renderScreen` `marks`), question text, numbered options with descriptions, multi-select
  `[ ]` / `[✔]` boxes and the `Submit` / `Next` button, the `Type something.` field and
  `N. Chat about this`; or the review step (`Review your answers` … `Ready to submit your
  answers?`). The card shows one question at a time, like the CLI, and follows the CLI's tabs
  (clicking a tab sends ←/→). Answers are keys for the question on screen (`screenAskSteps`;
  multi-select reads the cursor before walking to Submit).
  Options with previews use another layout (labels left, the focused option's preview right, no
  "Other", unnumbered `Chat about this`; a digit only moves the cursor, Enter picks):
  `parsePreviewScreen` reads it, the card shows the preview the CLI draws, and clicking an option
  moves the CLI cursor so its preview appears. Where the transcript does have the call
  while it waits (older versions), the old one-card-for-all-questions path still applies.
- **Screen width**: ConPTY prints a full row and relies on the terminal wrapping at its width, so
  the screen model must know the width or the next row's text ends up on the same line (this
  garbled every dialog on Windows). `inferCols` takes it from the last full-width rule Claude Code
  drew. A host API giving xterm's own screen (with attributes) would be the robust answer.
- A card disappears when the prompt leaves the screen (it is hidden at once when answered from the
  chat and comes back if the dialog is still there after the hold time), or when the transcript
  gets the call's result.

## Prompt catalogue (Claude Code 2.1.321 on Windows, Codex 0.x)

How verified: **[code]** = read in Claude Code's shipped bundle (`claude.exe` is a Bun binary with
the JS inside; strings and key handlers read as data, never run); **[doc]** = docs; **[test]** =
unit fixture only. Nothing here was driven live; see "Test live" below.

### Select lists (shared component) [code]

- A digit `1`–`9` picks that option at once (`/^[0-9]$/`, index into the visible options).
- An option that is a text field (`type: "input"`): its digit only focuses it (unless it already
  has text, or allows an empty submit); then typing goes into the field; Enter submits it.
- `↑`/`↓` (also Ctrl+P/N) move the cursor `❯`; Enter picks the focused option; Esc = cancel
  (for permission dialogs: deny); PageUp/PageDown page.
- **Tab** on a focused option toggles "amend" mode on "Yes" / "No": the option becomes a text
  field ("and tell Claude what to do next" / "… differently"), Enter sends the choice WITH the
  text back to the model. The frame shows a `Tab to amend` hint when it is available.
- Every key must be its own write: Ink parses a chunk as one input string, and a digit only
  counts when it arrives alone. `driver.ts` writes one key per write, ~70 ms apart.

### Tool permission (Bash, PowerShell, Edit/Write, WebFetch, MCP tools, …) [code]

Frame title = the tool ("Bash command", "Edit file", …), the command / diff / URL, then
"Do you want to proceed?" (or "Do you want to make this edit to x?", "Do you want to allow Claude
to fetch this content?", "Do you want to allow this connection?"). Options:

1. `Yes` (`yes`)
2. `Yes, and don't ask again for … commands in <dir>` / `Yes, allow all edits during this
   session (shift+tab)` / `Yes, and always allow access to <dir> for this session` / `Yes, and
   switch to <mode> for this session` (present depending on the tool and suggestions)
3. `No, and tell Claude what to do differently (esc)` (`no`; some dialogs: `Deny, and tell …`)

Keys: digit; Esc = No. **No with feedback**: with "Tab to amend": `↓`×n to the No option, Tab,
the text, Enter (feedback goes into the same turn's tool result). Without it (older versions,
Codex): digit for No, wait until the dialog is gone, then the feedback as a normal message.
Confidence: high for digits/Esc; medium for the Tab-amend path (read from code, not driven).

### Plan approval (ExitPlanMode) [code]

"Would you like to proceed?" with, depending on mode/availability: `Yes, and use auto mode`,
`Yes, auto-accept edits`, `Yes, manually approve edits` (labels from the `plan-keep-context`
variant, or `Yes, and switch to <mode> for this session`), `No, keep planning`, and a text option
`Tell Claude what to change`; hint `shift+tab to approve with this feedback`. Keys: digit; text
option: digit (focus) + text + Enter. Confidence: medium (option set varies by version / mode, so
the card always uses what is on screen).

### AskUserQuestion [code]

1–4 questions, 2–4 options each, plus an automatic `Type something.` ("Other", a text field) and a
separate `Chat about this` row. With several questions a tab bar (`← ☐ Header … ✔ Submit →`).

- Single-select: digit picks and moves to the next question; with ONE question it submits at once.
  "Other": digit `n+1` focuses the field, type, Enter.
- Options with `preview`: side-by-side layout where digits only move the cursor; Enter picks.
- Multi-select: digit toggles; the cursor starts on option 1; `↓` past the last row ("Other")
  focuses the `Submit` / `Next` button; Enter presses it. Typing on the focused "Other" row fills
  and selects it.
- After the last of several questions: review step "Ready to submit your answers?" with
  `Submit answers` / `Cancel` → Enter (the first, focused).
- Esc cancels the whole dialog (rejects the tool call); `n` adds notes (preview layout).

`keys.ts` `askSteps` encodes this, waiting for the next question's text between questions and
pressing Enter on the review step only when it shows. Confidence: medium-high for single-select,
medium for multi-select and previews.

### Not answered from the chat (answer in the terminal)

- **Trust folder** ("Quick safety check: Is this a project you created or one you trust?" →
  `1. Yes, I trust this folder` / `2. No, exit`), **new MCP server** ("New MCP server found in this
  project: x" → `Use this MCP server` / `Use this and all future MCP servers in this project` /
  `Continue without using this MCP server`), **managed settings approval**: shown at startup,
  before the session transcript exists, so the chat has nothing to show them in (it says "Waiting
  for the agent's session…"). All are plain select lists (digits work) — a future
  "startup dialog" card could reuse `PermissionPanel` with a wider question matcher.
- **`/model`**, **rewind** (Esc Esc: `Restore code and conversation` / `Restore conversation` /
  `Restore code` / `Summarize from here` / `Never mind`): user-initiated in the TUI. From the chat,
  `/model <alias>` typed in the composer works without the picker.
- **MCP elicitation** forms (`waitingFor: "input needed"`): free-form fields, not mapped.

### Codex [code: UI strings in `codex.exe`]

"Would you like to run the following command?", "Would you like to make the following edits?",
"Would you like to grant these permissions?", "Do you want to approve network access to "host"?";
the command / reason is drawn between the question and the options. Options: `Yes, just this once`,
`Yes, and don't ask again for this command in this session` (or `… commands that start with …`,
`Yes, and allow this host …`), `No, continue without running it`, `No, and tell Codex what to do
differently`. Detected by the same matcher; answered by digit (Codex's list view takes digits —
medium confidence, not driven); feedback = No, then a message. Codex has no AskUserQuestion
equivalent in the transcript the chat reads.

## Structured signals

### Process status file (implemented, read-only)

`~/.claude/sessions/<pid>.json` has `status` (`busy` | `idle` | `waiting`), `waitingFor` and
`statusUpdatedAt`. From the code: `waiting` when a dialog is up; `waitingFor` is a short reason —
literals seen: `"input needed"` (elicitation / question dialogs), `"dialog open"`,
`"sandbox request"`, `"worker request"`, `"goal proposal"`, and `"permission prompt"` in the
SDK-side mapping; tool-permission dialogs supply their own value (not pinned down — the card only
relies on `status === "waiting"`). Observed live in the user's registry: `busy` / `idle`.
`useProcessStatus` polls
it (1 s, only while something is pending) for the terminal's session id; it corroborates a screen
prompt when the transcript lags and gates question keys. Internal format: missing = no signal.

### Hooks (evaluated, not implemented)

Claude Code 2.1 has `PermissionRequest` (input: `tool_name`, `tool_input`,
`permission_suggestions`, `mcp_server`), `PreToolUse`, `Notification` and `Elicitation` hooks. A
hook could write the pending request to `.quadflow/local/…` for the chat to read. Not done because:

1. It adds nothing the chat lacks: the tool call (name + input) is already in the transcript
   before the dialog, "is it waiting" is in the status file, and the hook does NOT get the option
   list — the options (which vary by suggestions / mode) are only on screen.
2. A hook that *answers* (returns allow/deny and so bypasses keystrokes) would have to block until
   the chat decides, which also blocks the terminal's own dialog — answering in the terminal (the
   fallback that must always work) would break, and a crashed chat would stall the agent until
   the hook timeout.
3. It means writing to the user's / project's `.claude/settings*.json` and running a command on
   every permission request (the claude-code plugin does this only for Missions worktrees with
   `SCOPE_HOOK_SOURCE`); the risk is not worth a signal we already have.

If keystrokes prove unreliable on some setup, the better structured route is launching the agent
through the SDK / `--permission-prompt-tool` (an MCP tool that answers permissions), owned by the
claude-code plugin, not a passive hook.

## Test live (Windows / ConPTY)

1. Bash permission: buttons 1/2/3, keyboard 1/2/3 and Esc with the chat focused (composer empty),
   "No…" with feedback (check the feedback arrives in the tool result via Tab-amend).
2. Edit / Write permission: diff preview; "allow all edits" option.
3. WebFetch and an MCP tool permission (title / target).
4. Subagent permission (main transcript only has the Agent call): card from the screen.
5. ExitPlanMode in plan mode: each option, and "Tell Claude what to change" with text.
6. AskUserQuestion: one single-select question; "Other" text; two questions (review step);
   multi-select with and without "Other"; options with previews.
7. Codex: command approval by digit, and "No" + feedback message.
8. Narrow terminal (wrapped option labels / question text) and a resized terminal.
