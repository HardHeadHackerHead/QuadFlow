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
  returned (screenshots) stay visible. A running shell command shows a clock with the timeout the
  agent gave it ("⏱ 1m 05s / 10m", amber near the limit); a finished one keeps its timeout ("⏱ 10m"),
- Claude Code subagents (Agent / Task calls) as compact live rows where they were launched (see
  **Subagents** below),
- "Conversation compacted", API errors, and a notice when Claude Code continued in another
  session after `/clear` or `/resume` (the chat follows it there),
- what you did not type as compact rows instead of your own bubbles: background task
  notifications, messages from other Claude sessions, `!` shell runs, memory notes (older Claude Code versions), interrupts,
- turns folded into "Worked for 2m 13s · 4 files +45 −12", hover actions to rewind or edit and resend your messages, find in the conversation, a prompt minimap and a header with status, branch, PR and session stats (see **Timeline** below).

**File paths** in replies are live: `src/foo.ts` / `src/foo.ts:42` in inline code and links to
files open in QuadFlow's **Editor** (files outside the project, or without the Editor plugin, are
shown in the file manager). Images the agent names — `![](out/shot.png)`, or a path alone on its
line like `out/shot.png` — show inline as thumbnails (loaded when scrolled into view, up to 10 MB;
click for full size). Paths resolve against the agent's directory; only files inside the project or
your home folder are read, anything else stays text.

**Talk to the agent** from the composer at the bottom — one card in the message column, with a
dock of thin rows fused onto its top. Everything is typed into the terminal exactly as if you
typed it there, so the CLI does the work:

- **Enter** sends, **Shift+Enter** is a new line. While the agent works, Enter **queues** the
  message (the CLI reads it at its next step); **Ctrl+Enter** sends the queue now (Claude Code's
  `Ctrl+X Ctrl+S`). The one round button is Send, Queue, or — while the agent works and nothing is
  typed — **Stop** (Esc; Esc in the empty composer does the same).
- **+** attaches files: images (also pasted, or dropped from the file manager) attach as images;
  any other file or folder becomes an `@path` mention chip. Images are saved in the project's
  `.quadflow/local` folder for a day when they were pasted.
- **`@`** anywhere opens a fuzzy file search over the project (files the session touched first);
  **`/`** at the start lists built-in commands, project and personal skills and custom commands
  (`.claude/skills`, `.claude/commands`; Codex: its commands and `~/.codex/prompts`). Anything the
  menu does not know is still sent as typed.
- The footer shows Claude Code's **permission mode** (read from the terminal; picking one presses
  Shift+Tab until the terminal shows it), the **model** (picking one sends `/model <id>`) and a
  **context ring** for the latest request.
- **Up** in the empty composer takes Claude Code's queued messages back for editing, like Up in the
  CLI (Enter queues them again, **Put back** / Esc restores them); without a queue, Up / Down browse
  your earlier prompts.
- What you typed and did not send is kept per chat (its terminal): switching projects and back,
  or closing and reopening the chat view, gives back the text, the caret, the @file chips and the
  attached images (`src/composer/drafts.ts`; text and chips also survive a restart, in plugin
  storage). Sending clears it.

Every message shows at once, greyed out, until the agent has it. The dock above the composer holds:

- **Queued** messages, with **Send now** and, on hover, **Edit** / **Remove** (Claude Code).
- **Running agents** (the agents strip; see Subagents below).
- **Approvals**: when the agent asks to run a command, edit a file (with a diff preview), fetch a
  URL or use an MCP tool, a card shows what it wants and the options; a button — or its digit, and
  Esc to deny, while the chat has focus and the message box is empty — presses that option in the
  terminal. "No, and tell Claude…" opens a field for what to do instead. Works for Claude Code and
  Codex prompts.
- **Plan approval** (ExitPlanMode): the plan with the options the terminal offers (auto-accept,
  manual approval, keep planning, "Tell Claude what to change" with a text field).
- **Questions** (AskUserQuestion): pick options (single or multiple choice), type an "Other"
  answer, answer several questions, then **Answer** — the chat plays the keys into the terminal's
  question dialog. When the dialog is not visible in the terminal, use **Terminal** to answer there.

- **Working · 1m 05s**, and notices (for example when the terminal could not be written).

How each dialog is detected and answered, and what was verified: `src/approvals/README.md`.

Long sessions stay fast: only the rows near the viewport are rendered, the first view is the last
~1.5 MB of the transcript and **Load earlier messages** pages in older history. While you read
further up, new messages do not move the view; **Jump to latest** (with the number of new items)
returns to the bottom.

### Timeline

- **Turns fold.** Each prompt's work (tool calls, the agent's notes between them) folds into one
  line between your message and the answer: **Worked for 2m 13s · 4 files +45 −12 · 23 steps**
  (hover the file count for the list), **You stopped after 12s** when you interrupted it, and a
  live **Working for 1m 05s** while it runs. Plans, questions, shown pages, errors, your mid-turn
  messages and the latest task list stay visible in a folded turn. Click the line to open it; the
  header menu's **Expand all turns** opens every one. A turn without work shows its time under the
  answer, and turns far apart get a time separator.
- **Your messages** have hover actions: **Copy**, **Rewind** and **Edit & resend** (Claude Code).
  A small tick marks a message Claude Code took a file checkpoint for. Rewind asks first and shows
  what would be restored — the files Claude edited since, with +/− — and whether to restore the
  conversation and code, the conversation only, or the code only. Edit & resend rewinds the
  conversation (optionally the files) and puts the message into the composer to change and send.
  The chat does it with Claude Code's own `/rewind` menu, checking the terminal screen at every
  step (details under **How it works**); it needs the agent to be idle.
- **Copy turn** on a turn's final answer copies the prompt, a line per tool call and the answer as
  Markdown.
- **Find** (**Ctrl+F** anywhere in the chat): searches every message, tool call and output, opens
  the fold or group that hides a match, scrolls to it and highlights it; **Enter** / **Shift+Enter**
  next / previous, **Esc** closes. **Search older** loads the rest of the session first.
- **Minimap** on the chat's scrollbar (wide tiles, three prompts or more): a tick per prompt where
  it is in the conversation (the scrollbar's thumb shows the visible part), the turn you read
  highlighted. Hover a tick for the prompt and the start of its answer; click to jump.
- **Task lists:** Claude Code's task tools (TaskCreate / TaskUpdate / TaskList, which replace
  TodoWrite on most models) show as one live card with the latest state; earlier calls are one-line
  rows ("Added task #3 · …", "Task #3 → done"). Earlier TodoWrite updates are compact the same way.

The **header** shows a status dot (working / needs input / idle), the title (double-click to rename
it with Claude Code's `/rename`, while the agent is idle), the git branch, the pull request the
session opened (`#482`, links to it), the session's estimated cost and lines changed, the model and
the context used. Its menu: Find, Expand all turns, Rename, Copy as Markdown, Copy session ID, Show
transcript file, Open in session browser, Show the terminal beside.

After a rewind, Claude Code keeps the rewound messages in the session file; the chat drops them as
soon as the next prompt continues from the earlier point (until then they stay visible, as they
would come back in Claude Code if you exited before your next prompt).

### Subagents

- **Where they were launched:** one compact row per Agent / Task call — status, type, description,
  live elapsed time, tool count and, while it runs, what it does now ("Read src/foo.ts"). Agents
  launched together are one card, "3 agents · 2 running · 1m 05s". A background agent's row stays
  live until it finishes and then shows its report; its completion (the hand-back message / task
  notification) is a one-liner linked to it ("Explore finished · 2m 10s · Report · Open") instead
  of an unrelated row. The disclosure shows the prompt and the report in place.
- **Agents strip** (above the composer, while anything runs): running agents (nested ones marked)
  and background commands with elapsed times; a pill opens the agent, the label lists everything
  the session started (Stop per agent). **Background** presses Ctrl+B (send the running foreground
  agent or command to the background), **Stop all** presses Ctrl+X Ctrl+K twice (stop every
  background agent; click twice to confirm).
- **Agent view:** clicking an agent shows its own transcript instead of the timeline (same rows and
  cards; nested agents open deeper), with a breadcrumb back ("Main session › Explore: …"; Esc goes
  up one level, the main view keeps its scroll position). Instead of the composer, a bar shows the
  agent's state, and for a running agent:
  - **Talk to this agent** — Claude Code lets you message a running subagent yourself from its
    agent panel below the prompt. The chat does that with keys: ↓ from the empty prompt into the
    panel, ↓ to the agent's row, Enter. It checks each step on the terminal screen and only
    enables its composer once the CLI shows `Message @name…`; every message is checked against
    that again before it is typed. **Back to main** (and leaving the agent view) opens the `main`
    row again, so the normal composer talks to the main session. When a step cannot be confirmed
    it says so and offers **Talk in the terminal**.
  - **Stop** — selects the agent in the panel and presses `x`.

  Finished agents leave the CLI's panel, so their bar is read-only.
- Codex `spawn_agent` calls show as agent rows (Codex does not keep their transcripts in the
  session file).

### On its own (session browser)

Open **Agent Chat** from the Tools menu: it lists the recent Claude Code and Codex sessions of the
current project, newest first, with their title (Claude Code's session title, else the first
prompt), age and size. Pick one to read it as a chat (read-only; it still follows the file if the
session is running). **Resume session**, at the bottom where the composer goes, starts the agent
resuming that session in a new terminal. The picked session is remembered with the tile. History's
"read in chat" opens sessions here too.

After QuadFlow restarts, a terminal's chat shows the same card in place of the composer until its
agent is resumed (in that terminal, with its model, effort and approval mode), so nothing is typed
into the bare shell meanwhile. Needs QuadFlow with plugin API 1.7.

### Pages from the agent (`quadflow show`)

Agents can put an interactive HTML page (a chart, a diagram, a table of numbers, a UI mockup)
inline in the chat, above their reply, with the CLI command this plugin adds:

```bash
quadflow show report.html --title "Bundle size by package"   # --json for {"ok":true,"data":{id,title,file,…}}
```

The command (Node sidecar, `sidecar/index.ts` → `bin/sidecar.mjs`; needs `node` on PATH) checks
the file (`.html` / `.htm`, at most 2 MB, text), copies it to the plugin's app-wide data folder,
`<app data>/plugins/agent-chat/renders/<id>.html` (the `pluginData` scope; later edits to the
source do not change the chat), records the project it was shown from (and the folder it ran in,
e.g. a git worktree) in `renders/<id>.meta.json`, and prints `Shown in Agent Chat: <title> (<id>)`,
the copy's path and the ready-to-paste `answer` / `update` / `data` commands (`commands` with
`--json`). Ids are globally unique (time, random, slug), so every subcommand that takes an `<id>`
finds the page from any folder — another project, a worktree, no project — and notes `(page lives
in <project>)` when it is another project's. Outside any project the page is kept with no project.
Pages shown by 0.5 (in `<project>/.quadflow/local/plugins/agent-chat/renders/`) are still found
there, in the project the command runs in, and shown and answered where they are. On QuadFlow
2.7, whose CLI does not resolve a git worktree to its project, the sidecar does (it reads the
worktree's `.git` file; `src/show/store.ts`). The chat recognizes the agent's Bash / PowerShell call (Claude Code and Codex)
and shows the copy instead of the tool row: fitted to its content height (up to 1600 px), themed
like the chat (light / dark follow live), with a fullscreen overlay and **Show file**. A failed
call shows its error.

#### Answers

A page can ask the user something (pick a layout, rank items, fill a few fields, mark up a
mockup). The answer is **only saved**; the agent reads it with `quadflow show answer <id>` — the
chat never types it to the agent.

- **In the page:** a plain `<form>` needs no script (named fields are captured: radios → the
  value, one checkbox → true/false, checkbox groups / multi-selects → arrays); a submit is the
  answer. Scripts use `qf.save(data)` (draft), `qf.submit(data)` (checks `required` fields
  first), `qf.skip()` (Promises), `qf.validate()`, `qf.answer` (`{status, revision, data}` or
  null) and the `qf:answer` / `qf:edit` events (bridge in `src/show/page.ts`, form helpers in
  `src/show/form.ts`). Calling `qf.save` — or `<meta name="qf-answers" content="manual">` —
  turns the automatic form capture off.
- **Forms are styled** (`src/show/kit/forms.css` / `forms.js`, injected into every page; zero
  specificity, so the page's own CSS wins; opt out with `<meta name="qf-style" content="none">` or
  `class="qf-plain"`): theme-matched fields, buttons and fieldsets; radio / checkbox groups styled
  by their content — up to five short labels: a segmented bar (radio) or pills (checkbox);
  options with a description (`<small>`, `.desc`, `data-desc`): cards (one per row when the text
  is long or has code); labels with code, over 22 characters or several lines, or more than six: a
  list;
  `data-qf-choices="cards|pills|segmented|list|none"` forces one. The inputs stay real (invisible
  over the option), so capture, restore and the keyboard keep working. `required` fields are
  marked and checked on submit (errors inline, the first invalid field focused and scrolled into
  view). The submit row sticks to the bottom while the page scrolls in its frame.
- **Components** (`src/show/kit/core.js`, `charts.js`, `inputs.js`, `display.js`, `kit.css`;
  injected only into pages that use a `<qf-…>` element or `qf.ui`): `qf-bar-chart`,
  `qf-line-chart`, `qf-donut`, `qf-sparkline`, `qf-stats`/`qf-stat`, `qf-table`, `qf-options`,
  `qf-rank`, `qf-kanban`, `qf-slider`, `qf-rating`, `qf-tags`, `qf-compare`, `qf-timeline`,
  `qf-tabs`, `qf-callout`, `qf-code`, `qf-diff`, `qf-question` (usage in `docs/show.md`; every one in
  `docs/examples/kit-gallery.html`, examples to start from in `docs/examples/{form,steps,question,options,dashboard}.html`, printed by `quadflow show kit <name>`; the full reference is `docs/show-kit.md`, printed by `quadflow show kit`). Light-DOM
  custom elements: data as JSON in a child `<script type="application/json">` (or `el.data`),
  options as attributes; one with `name` keeps its value as JSON in a hidden
  `<input data-qf-json>`, captured, restored and locked like any field. Charts follow one mark
  spec (≤ 24px bars with a rounded data end, 2px lines, hover / keyboard tooltips, a legend for
  two or more series, a **Table** view) and a categorical palette validated for color-vision
  deficiencies in both modes.
- **Saved** next to the render as `renders/<id>.answer.json`: `{status: draft | submitted |
  declined, revision, updatedAt, data}` (a draft that edits a submitted answer keeps that one in
  `final`), at most 1 MB (a larger one shows an error in the page). Drafts are written 300 ms after
  the last change and flushed when the card unmounts or the project changes, so switching projects
  and back restores the input and the page's scroll position. The frame's messages are accepted
  only from that iframe. A render read from a worktree's own data folder is answered there (plugin
  API 1.11 `fs … { projectRoot }`; on older QuadFlow such pages are read-only). On QuadFlow before
  plugin API 1.11 a write for another project waits until that project is open again.
- **The card** shows **Waiting for your answer** while an agent runs `show answer <id> --wait`,
  **✓ Answered**, **Skipped**, and **Skip** while unanswered. Its bar sticks to the bottom of the
  chat while the page is taller than the view and offers **Submit** while the page's own submit
  button is out of view. After a submit it confirms what happened, with **Change answer** (a new
  revision): **Sent to the agent** (one was waiting), **The agent has your answer** (this chat's
  transcript shows a `show answer` that printed this revision), or — nobody waits — **Tell the
  agent**, which puts `I answered "<title>" (show <id>)` into the terminal's message box (you send
  it). Whether an agent waits comes from the waiting marker *and* this chat's transcript
  (`src/show/reads.ts`): when the chat ran `--wait` for the page and every such call ended
  (returned or stopped), a still-live marker belongs to a command that outlived its stopped shell
  (on Windows a `quadflow` started from Git Bash does) and does not count.
- **The command:** `quadflow show answer <id> [--wait <seconds>] [--draft] [--json]` prints the
  submitted answer (or that it was skipped) and exits 0; with no answer yet it exits **3** (with
  `--json`: `{"ok":true,"data":{"answered":false,"status":"none"|"draft",…}}`; an unknown id is
  `{"ok":false,"error":{"code":"not_found"}}`, also 3). `--wait` (at most 600 s) reads the file every
  500 ms and writes `renders/<id>.waiting.json` (`pid`, `startedAt`, `expiresAt`, `title`) while it
  waits; a marker past its expiry or whose process is gone counts as not waiting. With plugin API
  1.11 it also sets a project attention item: when you are in another project, a toast says
  "Claude in <project> is waiting for your answer: <title>" (**Go there** switches and scrolls to
  the card) and the project gets a badge in the sidebar until the wait ends.

#### Page quality: defaults, checks, snapshots, a test set, feedback

Agents write pages inconsistently, so the page system does the design work and checks every page:

- **Defaults** (`src/show/kit/layout.js`, `steps.js`, `layout.css`, injected into every page with
  the forms): a page with a `<title>` that does not start with a heading gets a **header** (the
  title, and `<meta name="description">` or its first paragraph as the intro; off with
  `<meta name="qf-header" content="off">` or for pages that lay out `<body>` as a row / grid).
  Images, canvases and SVG shrink to the column; a table wider than the frame scrolls in its own
  box; long words wrap. A `<form>` with three or more questions is asked **step by step**: a
  progress bar (its segments jump back to visited steps), Back / Next (Next checks the step's
  required fields; Enter moves on), a review step listing every answer with **Edit** links, then
  Submit. Questions are fieldsets, `<qf-question>`s, named kit inputs, labels with their field or
  blocks of named fields; text right before a question belongs to it; runs of one-line fields
  (text, number, date, select …) share a step (at most four), so a short settings form stays one
  page. Explicit steps: `data-qf-step` on sections; `<form data-qf-steps="off|on">` turns it off /
  forces it. Every field stays in the form (hidden steps are `display: none`), so drafts, restore,
  validation (a failed submit opens the step with the problem) and answers are unchanged; a
  restored draft opens at the first step that is missing something; an answered page shows the
  review read-only (Change answer brings the Edit links back); the chat's own Submit is offered
  only on the review step. `<qf-question>` (`src/show/kit/questions.js`) asks one question with
  options that have a title, description, icon (emoji / inline SVG) and an HTML **preview** shown
  in one area that follows the option pointed at or picked (or `preview="inline"`); types
  `choice`, `multi`, `text`, `scale`. Plain forms get the same previews with `data-qf-preview`
  inside an option's label.
- **Checks when shown** (`src/show/lint.ts`, pure, with a small forgiving HTML parser):
  `quadflow show` prints warnings after its usual lines (`--json`: `data.warnings: [{code,
  message, hint}]`) and never refuses a page for them: no title, fixed widths over ~600px (also
  fixed grid tracks) and vw / vh sizing, fixed background colors on large areas or many fixed
  colors and no theme variables, network / file resources and network calls (blocked anyway),
  nested frames, scripts that do not parse, fields without a name (left out of the answer, unless
  the page answers by script), choice options without a label or with the same label, many
  questions with steps turned off, unknown `qf-*` elements, bad or missing component JSON,
  `qf-question` without options, very large pages. At most three warnings per code. The agent docs
  ask for one fix pass, not a loop.
- **Snapshots** (`sidecar/snapshot.ts`, `src/show/snapshot.ts`): `quadflow show snapshot <id |
  file.html> [--out] [--width] [--theme] [--scale] [--full] [--json]` builds the exact document
  the chat writes into its frame (`snapshotDocument`: the page, the theme tokens, the injected kit,
  the frame's Content-Security-Policy first in `<head>`), renders it in a headless Chromium
  (Microsoft Edge on Windows — WebView2's engine — else Chrome / Chromium; `QUADFLOW_SHOW_BROWSER`
  names another) with a throwaway profile, no window and no focus, over the DevTools protocol, and
  writes a PNG (default: `%TEMP%/quadflow-show/<page>-<theme>-<width>.png`, the first 1600 px —
  what the chat shows at once). It then runs the layout check (`src/show/kit/check.js`, also used
  by the GUI harness) and reports render problems: wider than the frame, broken components,
  images that did not load, script errors and blocked loads, very tall pages. The chat keeps its
  current theme tokens in the plugin's data (`theme.json`, written when a card renders) so a
  snapshot looks like the chat; without it the defaults are used. It needs neither QuadFlow's
  window nor a core change, and works on every QuadFlow that runs the plugin; it fails with a
  clear message when no Edge / Chrome is installed. The browser process tree is the command's own
  and is killed afterwards.
- **A standing test set** (`test/pages/`, 29 realistic, messy agent pages — long options with
  code, a 60-row table, bare HTML, deep nesting, twelve questions, odd component data, 8,000
  words, a fragment, pages fighting the defaults with their own CSS, data-URL mockups, the
  original problem page, …; `test/pages/expect.json` says what each is about, the lint codes it
  must get and the render problems the chat may show for it): `test/show-pages.test.ts` checks the
  lint output of every page; `scripts/ui/agent-chat-pages.test.mjs` shows every page in the real
  chat at a narrow and a wide window in dark and light and fails on anything wider than its frame,
  sideways scrolling, broken components, script errors or blocked loads not accepted for that page
  (the page bridge records them as `qf.errors`), and saves a
  screenshot of every card (`QF_UI_SHOTS_DIR`) for review. No baseline images are committed (116
  PNGs would bloat the repo); the layout checks are the assertions. It also runs the step-by-step
  flow and feedback end to end.
- **Feedback** (`src/show/feedback.ts`, `feedbackStore.ts`): every page card has a subtle 👍 / 👎
  (also on answered pages) and an optional note. QuadFlow keeps it — it is **never sent to the
  agent** or put into the chat: next to the render (`renders/<id>.feedback.json`) and in an
  app-wide index in the plugin's data (`feedback/<project key>-<id>.json`, one file per page), with
  the page title, the agent / provider and session, the times, the rating, the note, the answer
  state, the project root and the page's path. Clicking the same thumb again removes it.

#### Reviewing page feedback (for developers)

When the user says "let's check the reviews":

```bash
quadflow show feedback               # this project's rated pages, newest first (👎 / 👍, note, page path)
quadflow show feedback --all --bad   # every project, only the bad ones (--good, --limit n, --json)
quadflow show feedback copy <id> plugins/agent-chat/test/pages   # the page + its feedback, to add to the test set
```

Then open the page (`page:` path) or render it as the chat did with
`quadflow show snapshot <file>`, fix the system (defaults in `src/show/kit/`, a lint rule in
`src/show/lint.ts`, docs in `docs/show-kit.md`) rather than the one page, add the copied page to
`test/pages/expect.json` with what it must produce, and run `npm test` and
`node --test scripts/ui/agent-chat-pages.test.mjs`. (The agent context docs do not mention
feedback on purpose: agents should not read it during normal work.)

#### Live pages, pop-out, pins and the gallery

- **Live pages.** `quadflow show update <id> <file.html>` replaces a shown page in place (same card
  and id; `renders/<id>.meta.json` carries its revision, the last 5 earlier versions are kept as
  `renders/<id>.v<n>.html`). The card loads the new revision under the old one and swaps when it
  has measured, so nothing jumps; a draft typed a moment ago is saved first, the saved answer,
  scroll position and step-by-step position come back. `quadflow show data <id> <file.json |
  json> [--replace | --append <key>]` writes `renders/<id>.data.json` (objects merge; `--append`
  grows a list, e.g. a log) and records `dataRevision` / `dataUpdatedAt` / `updatedAt` in the
  meta; every view of the page gets
  it without a reload (`qf.data`, `qf:data`, components with `data-from`, `data-qf-text`; see
  `docs/show-kit.md` "Live pages", `quadflow show kit live`). Both show "Live · updated 3s ago".
  Answers record the page revision they were given on (`pageRevision`).
- **Pop out.** Every card has a pop-out button: the page opens in its own **Agent Page** tile
  (`page`, state `{ page: { id, title, file, projectRoot } }`), next to the terminals, or in the
  flyout. The same page in several places shares one answer, feedback, pin and live state. Opened
  from the Tools menu, the tile offers the project's pinned and recent pages.
- **Pins: picture-in-picture.** The pin on a card (or `quadflow show <file> --pin`, `quadflow show
  pin|unpin <id>`) floats the page over the chat that showed it as a small live card in a corner
  (the real page in its frame, scaled; it updates with `show update` / `show data`). It shows the
  top of the page, or the element marked `data-qf-pip`. Drag it anywhere: it snaps to the nearest
  corner and steps around what floats over the chat (Jump to latest, a page's sticky answer bar,
  the find bar, the minimap; it lives above the composer and the approval dock, so never covers
  them); arrow keys move it too. Resize with the grip on its inner corner or + / − (small, medium,
  large). ‹ › cycle the chat's pins; click the page to grow it in place into a panel where it is
  fully interactive (answers, forms, kit inputs, feedback) with shrink (Esc), pop out, fullscreen,
  show it in the chat, "Show in all chats" and unpin. "–" (or Alt+P anywhere in the chat) collapses
  it to a pill ("● 3 pinned", the dot shows the most urgent pin); chats narrower than 520 px start
  that way. A pinned page that starts waiting for an answer comes forward by itself and pulses
  amber (not while another one is open in the panel); other live changes flash softly when shown,
  else mark ‹ ›. Settings → Agent Chat → "Pinned pages shown at once" (1 / 2 / 3) stacks them in
  the same corner. Corner, size, collapsed, the current pin and the pin open in the panel are kept per chat
  (a project switch and back restores the dock exactly, without animating into place) (`<provider>:
  <session>`, plugin storage, the last 200 chats). Pins are per project, in `pins/<project>.json` of the plugin's
  app-wide data (a project's 0.5 `renders/pins.json` is read until the first change moves it):
  `by: "agent"` for pins the CLI made (they unpin themselves 2.5 s after the user answers the
  page) and `allChats` for pins shown in every chat of the project; the user's own pins stay until
  unpinned. Pinned pages also come first in the galleries. Geometry, attention rules and the prefs
  model are pure (`src/show/pip/model.ts`, `test/pip.test.ts`).
- **Artifacts panel** (the header's box button): this session's **Pages** as a gallery of live
  thumbnails (pinned first, answered / waiting / draft / live / 👍👎 badges, search and filters;
  click to jump to it, pop out, pin), **Images** (pasted, returned by tools, image files the agent
  named on a line of their own, `quadflow show snapshot` PNGs) as a grid with a full-size viewer,
  **Published** claude.ai links, and **Files**. **All sessions →** opens the project gallery.
- **Agent Gallery** (`gallery` tile; the chat header's grid button, the panel, or "Agent Chat: Open
  the gallery"): the same cards for every session of the project. Pages come from the renders
  folder (one listing plus the small side files that exist); which session showed them, and the
  images and links, from `gallery/index.json`, which chats keep up to date as they show sessions
  (images that exist only inside a transcript are saved once as `gallery/images/<hash>.<ext>`).
  On open the gallery reads the recent part of sessions no chat has recorded yet, one at a time.
  A page opens in a preview (answers work there), pops out, or opens in its chat.

Agents learn the command from the context module **`agent-chat.show`** ("Show pages in Agent
Chat", `docs/show.md`): off by default; turn it on per project with
`quadflow context enable agent-chat.show` and off with
`quadflow context disable agent-chat.show`. It documents the theme contract: `<html
data-theme="dark|light">` and the `:root` variables `--qf-bg`, `--qf-surface`, `--qf-text`,
`--qf-muted`, `--qf-border`, `--qf-accent`, `--qf-series-1…8`, `--qf-good` / `--qf-bad` /
`--qf-warn`, `--qf-font`, `--qf-mono`.

Isolation: the page runs in an iframe with `sandbox="allow-scripts allow-forms"` (an opaque
origin: no access to QuadFlow, the plugin or the chat) loaded from the plugin's
`assets/render-frame.html`, which receives the page by `postMessage` and writes it into itself
under its own policy (`default-src 'none'`, inline scripts and styles only): no network, no nested
frames, no form submissions, links do not navigate. A `srcdoc` iframe would not work: it inherits
the app's CSP, which blocks inline scripts. While Agent Chat runs sandboxed (a non-first-party
install) its frame may not nest frames, so the card only names the page and offers **Show file**.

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
text or text with `@path` mentions as one bracketed paste, then Enter (`src/interaction/input.ts`;
other keys in `src/composer/keys.ts`); if the message does not reach the transcript, Enter is
pressed once more. Taking the queue back presses Up, waits for the transcript's `popAll` record,
then clears the CLI's input with `Ctrl+U`s — never Esc Esc (rewind) or Ctrl+C (interrupt).
The working state and approval prompts are read
from the terminal's screen (`src/interaction/`).

The session browser finds the session folders with `agents.sessionRoots()` and lists them through
the home scope: Claude Code keeps `~/.claude/projects/<project path, non-alphanumerics as
"-">/<session id>.jsonl`; Codex keeps `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, matched to
the project by the `cwd` of its first record. Only a few KB of each file are read for the list.

Rewind (`src/nav/rewind.ts`) types `/rewind` into the empty prompt, waits until the screen shows
the menu (a selected row and one of the newest prompts), presses Up one at a time until the
selected row shows the start of the message's text (with duplicates, only at the expected
position), presses Enter, then picks the action by its label on screen ("Restore code and
conversation", "Restore conversation", "Restore code") — its number key when the menu numbers
them, else arrows until it is selected and Enter. If a step cannot be confirmed it presses Esc and
says so. Claude Code then puts the prompt back into its input; the chat clears that with `Ctrl+U`s
and puts the text into its own composer. Turn durations come from `system/turn_duration` records,
checkpoints from `file-history-snapshot`, branch / PR / cost from `gitBranch`, `pr-link` and
`cost-state` (`src/providers/claudeTimeline.ts`); without them (older versions, Codex) durations
come from timestamps and the chips are absent.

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
| `agents:launch` | **Resume session**: in the session browser, and in a terminal's chat after a restart |
| `sidecar:runtime:node` | run the `quadflow show` command (a Node sidecar, started only by the CLI) |

Attached images and shown pages are written to the plugin's own project folder
(`projectPluginLocal`), which needs no permission. Opening files uses the Editor plugin's `editor/open` command.

## Develop

```bash
npm run build      # dist/ and bin/sidecar.mjs (the `quadflow show` command)
npm test           # parsers, rendering helpers, input encoding, paths, session browser, `show` (+ answers, lint, feedback, the page test set)
npm run dev        # rebuild on save (with `quadflow plugins dev add .`)
```
