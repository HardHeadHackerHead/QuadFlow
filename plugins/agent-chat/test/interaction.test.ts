import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChatItem } from '../src/parse.ts'
import { formatElapsed, inferActivity, pendingTurn, OUTPUT_FRESH_MS, STALE_MS } from '../src/interaction/activity.ts'
import { encodeMessage, encodeMessageWithImages, withImagePaths, PASTE_END, PASTE_START } from '../src/interaction/input.ts'
import { homeFrom, imageAbs, imageExt, joinPath, relToHome } from '../src/interaction/paths.ts'
import { detectPermissionPrompt } from '../src/interaction/prompt.ts'
import { renderScreen, stripAnsi } from '../src/interaction/screen.ts'

const E = '\x1b'
const T0 = Date.parse('2026-12-14T10:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()

const user = (at: number, text = 'do it'): ChatItem => ({ kind: 'user', id: `u${at}`, at: iso(at), text, images: [] })
const asst = (at: number, text = 'done'): ChatItem => ({ kind: 'assistant', id: `a${at}`, at: iso(at), text })
const tool = (at: number, done: boolean): ChatItem => ({
  kind: 'tool',
  id: `t${at}`,
  at: iso(at),
  toolUseId: `T${at}`,
  name: 'Bash',
  input: { command: 'ls' },
  result: done ? { isError: false, text: 'ok', images: [] } : null,
})

// ---------------------------------------------------------------- activity

test('pending turn: prompt without reply, tool without result, tool result, final reply', () => {
  assert.deepEqual(pendingTurn([]), { pending: false, pendingTool: false, since: null })
  assert.deepEqual(pendingTurn([user(T0)]), { pending: true, pendingTool: false, since: T0 })
  const running = pendingTurn([user(T0), asst(T0 + 1000, 'let me look'), tool(T0 + 2000, false)])
  assert.deepEqual(running, { pending: true, pendingTool: true, since: T0 })
  const resulted = pendingTurn([user(T0), tool(T0 + 2000, true)])
  assert.equal(resulted.pending, true)
  assert.equal(resulted.pendingTool, false)
  assert.equal(pendingTurn([user(T0), tool(T0 + 1, true), asst(T0 + 2)]).pending, false)
  // A compaction notice at the end does not end or start a turn.
  const notice: ChatItem = { kind: 'notice', id: 'n', at: iso(T0 + 3), tone: 'info', text: 'Conversation compacted' }
  assert.equal(pendingTurn([user(T0), notice]).pending, true)
  assert.equal(pendingTurn([asst(T0), notice]).pending, false)
  // Local slash commands do not make the agent work.
  assert.equal(pendingTurn([{ kind: 'command', id: 'c', at: iso(T0), name: '/model', args: '', output: '' }]).pending, false)
})

test('working needs recent terminal output when there is a signal', () => {
  const items = [user(T0), tool(T0 + 1000, false)]
  const base = { items, hasOutputSignal: true, lastTranscriptAt: null }
  assert.equal(inferActivity({ ...base, now: T0 + 60_000, lastOutputAt: T0 + 59_000 }).working, true)
  // The spinner stopped: interrupted, waiting for an approval, or stuck.
  const quiet = inferActivity({ ...base, now: T0 + 60_000, lastOutputAt: T0 + 60_000 - OUTPUT_FRESH_MS - 1 })
  assert.equal(quiet.working, false)
  assert.equal(quiet.pendingTool, true)
  // A fresh transcript change counts too.
  assert.equal(inferActivity({ ...base, now: T0 + 60_000, lastOutputAt: null, lastTranscriptAt: T0 + 59_500 }).working, true)
  // Exited terminal: never working.
  assert.equal(inferActivity({ ...base, now: T0 + 1, lastOutputAt: T0 + 1, exited: true }).working, false)
  // Nothing owed: idle no matter the output.
  assert.equal(inferActivity({ ...base, items: [user(T0), asst(T0 + 1)], now: T0 + 2, lastOutputAt: T0 + 2 }).working, false)
})

test('without a terminal signal a pending turn goes stale', () => {
  const items = [user(T0)]
  const base = { items, hasOutputSignal: false, lastOutputAt: null, lastTranscriptAt: null }
  assert.equal(inferActivity({ ...base, now: T0 + 30_000 }).working, true)
  assert.equal(inferActivity({ ...base, now: T0 + STALE_MS + 1 }).working, false)
  assert.equal(inferActivity({ ...base, now: T0 + STALE_MS + 1 }).pending, true)
})

test('elapsed time format', () => {
  assert.equal(formatElapsed(0), '0s')
  assert.equal(formatElapsed(59_999), '59s')
  assert.equal(formatElapsed(65_000), '1m 05s')
  assert.equal(formatElapsed(3_725_000), '1h 02m')
  assert.equal(formatElapsed(-5), '0s')
})

// ---------------------------------------------------------------- input encoding

test('single line is typed, then Enter in a separate write', () => {
  assert.deepEqual(encodeMessage('hello'), ['hello', '\r'])
  assert.deepEqual(encodeMessage('/model opus'), ['/model opus', '\r'])
  assert.deepEqual(encodeMessage('  trailing  \n\n'), ['  trailing', '\r'])
  assert.deepEqual(encodeMessage('   '), [])
  // Control characters would act as keys in the TUI.
  assert.deepEqual(encodeMessage(`a${E}[Ab\x03c`), ['a[Abc', '\r'])
})

test('multi-line text is one bracketed paste with CR line breaks', () => {
  assert.deepEqual(encodeMessage('line 1\r\nline 2\nline 3'), [`${PASTE_START}line 1\rline 2\rline 3${PASTE_END}`, '\r'])
  // The paste end marker inside the text cannot end the paste early.
  const [paste] = encodeMessage(`a\nb${PASTE_END}c`)
  assert.equal(paste, `${PASTE_START}a\rbc${PASTE_END}`)
})

test('image paths are appended on their own lines', () => {
  assert.equal(withImagePaths('look', []), 'look')
  assert.equal(withImagePaths('look  ', ['C:\\p\\a.png', 'C:\\p\\b.png']), 'look\n\nC:\\p\\a.png\nC:\\p\\b.png')
  assert.equal(withImagePaths('', ['/p/a.png']), '/p/a.png')
})

// ---------------------------------------------------------------- paths

test('image paths in projectPluginLocal', () => {
  assert.equal(imageAbs('C:\\Users\\me\\proj', '.quadflow', 'img-1.png'), 'C:\\Users\\me\\proj\\.quadflow\\local\\plugins\\agent-chat\\images\\img-1.png')
  assert.equal(imageAbs('/home/me/proj/', '.quadflow-dev', 'x.jpg'), '/home/me/proj/.quadflow-dev/local/plugins/agent-chat/images/x.jpg')
  assert.equal(joinPath('C:\\a', 'b/c'), 'C:\\a\\b\\c')
  assert.equal(homeFrom('C:\\Users\\me\\.claude\\projects\\x\\s.jsonl', '.claude/projects/x/s.jsonl'), 'C:\\Users\\me')
  assert.equal(homeFrom('/home/me/.claude/s.jsonl', '.claude/s.jsonl'), '/home/me')
  assert.equal(homeFrom('/elsewhere/s.jsonl', null), null)
  assert.equal(relToHome('C:\\Users\\Me\\proj\\.quadflow\\x', 'c:\\users\\me'), 'proj/.quadflow/x')
  assert.equal(relToHome('D:\\proj', 'C:\\Users\\me'), null)
  assert.equal(imageExt('image/PNG'), 'png')
  assert.equal(imageExt('image/svg+xml'), null)
})

// ---------------------------------------------------------------- screen model

test('screen: plain text, CR overwrite, erase', () => {
  assert.deepEqual(renderScreen('a\r\nb\r\n'), ['a', 'b'])
  assert.deepEqual(renderScreen('hello\rJ'), ['Jello'])
  assert.deepEqual(renderScreen(`hello${E}[3D${E}[K!`), ['he!'])
  assert.deepEqual(renderScreen(`${E}[31mred${E}[0m ${E}]0;title\x07ok`), ['red ok'])
})

test('screen: relative redraw (cursor up + erase line) replaces the old frame', () => {
  const frame1 = 'spinner 1\r\nline\r\n'
  const redraw = `${E}[2K${E}[1A${E}[2K${E}[1A${E}[2K${E}[G`
  assert.deepEqual(renderScreen(`${frame1}${redraw}spinner 2\r\nline\r\n`), ['spinner 2', 'line'])
})

test('screen: absolute positioning relative to the viewport (ConPTY)', () => {
  // A 3-row viewport: the 4th line scrolls, then CUP 1;1 addresses the new top.
  const raw = `one\r\ntwo\r\nthree\r\nfour${E}[1;1HTWO${E}[3;1H${E}[Kfive${E}[3;5H`
  assert.deepEqual(renderScreen(raw, { rows: 3 }), ['one', 'TWO', 'three', 'five'])
  // Inferred from the highest row addressed.
  assert.deepEqual(renderScreen(`${E}[2;1Hb${E}[1;1Ha`), ['a', 'b'])
  assert.deepEqual(renderScreen(`x${E}[5Cy`), ['x     y'])
})

test('stripAnsi', () => {
  assert.equal(stripAnsi(`${E}[1;32mok${E}[0m ${E}]8;;http://x${E}\\link${E}]8;;${E}\\`), 'ok link')
})

// ---------------------------------------------------------------- approval prompt

const BASH_PROMPT = [
  '────────────────────────────────────────────────────────────',
  ' Bash command',
  '',
  '   npm test',
  '   Run the tests',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for npm test commands in",
  '      C:\\Users\\me\\proj',
  '   3. No, and tell Claude what to do differently (esc)',
  '',
]

test('detects a Bash approval prompt at the bottom of the screen', () => {
  const p = detectPermissionPrompt(['● Running the tests.', '', ...BASH_PROMPT])
  assert.ok(p)
  assert.equal(p.title, 'Bash command')
  assert.deepEqual(p.detail, ['npm test', 'Run the tests'])
  assert.equal(p.question, 'Do you want to proceed?')
  assert.deepEqual(
    p.options.map((o) => [o.key, o.label, o.selected]),
    [
      ['1', 'Yes', true],
      ['2', "Yes, and don't ask again for npm test commands in C:\\Users\\me\\proj", false],
      ['3', 'No, and tell Claude what to do differently (esc)', false],
    ],
  )
})

test('detects the boxed (older) edit prompt, with a key hint below', () => {
  const screen = [
    '╭──────────────────────────────────────────────╮',
    '│ Edit file                                    │',
    '│ src/a.ts                                     │',
    '│                                              │',
    '│ Do you want to make this edit to a.ts?       │',
    '│ ❯ 1. Yes                                     │',
    '│   2. Yes, allow all edits during this session│',
    '│   3. No, and tell Claude what to do (esc)    │',
    '╰──────────────────────────────────────────────╯',
    '  Esc to cancel',
  ]
  const p = detectPermissionPrompt(screen)
  assert.ok(p)
  assert.equal(p.title, 'Edit file')
  assert.equal(p.question, 'Do you want to make this edit to a.ts?')
  assert.equal(p.options.length, 3)
  assert.equal(p.options[1].label, 'Yes, allow all edits during this session')
})

test('detects the prompt through the screen model from raw output, and loses it once answered', () => {
  const draw = BASH_PROMPT.join('\r\n')
  const raw = `● Running the tests.\r\n\r\n${draw}`
  const p = detectPermissionPrompt(renderScreen(raw))
  assert.equal(p?.question, 'Do you want to proceed?')
  // The user pressed 1: the TUI erases the dialog (cursor up + erase) and prints the tool output.
  const erase = `${E}[2K${E}[1A`.repeat(BASH_PROMPT.length - 1) + `${E}[2K${E}[G`
  const after = `${raw}${erase}● Bash(npm test)\r\n  ⎿  12 passing\r\n`
  assert.equal(detectPermissionPrompt(renderScreen(after)), null)
  // Moving the selection only redraws the cursor marks: still the same prompt.
  const moved = `${raw}${E}[4A${E}[2G ${E}[1B${E}[2G❯${E}[3B`
  const q = detectPermissionPrompt(renderScreen(moved))
  assert.equal(q?.signature, p?.signature)
  assert.deepEqual(
    q?.options.map((o) => o.selected),
    [false, true, false],
  )
})

test('no false positives on ordinary output', () => {
  // Claude asked a question with a numbered list in its reply: the input box follows.
  const reply = [
    '● Which approach do you prefer?',
    '',
    '  Do you want to proceed?',
    '  1. Yes, refactor first',
    '  2. No, patch it',
    '',
    '╭────────────────────────────────────────────╮',
    '│ >                                          │',
    '╰────────────────────────────────────────────╯',
    '  ? for shortcuts',
  ]
  assert.equal(detectPermissionPrompt(reply), null)
  // Same without a box (newer input style).
  assert.equal(detectPermissionPrompt([...reply.slice(0, 6), '────────────────', '> ', '────────────────', '  ? for shortcuts']), null)
  // A question with options that do not start at 1 / with Yes.
  assert.equal(detectPermissionPrompt(['Do you want to proceed?', '2. Yes', '3. No']), null)
  assert.equal(detectPermissionPrompt(['Do you want to proceed?', '1. Maybe', '2. No']), null)
  assert.equal(detectPermissionPrompt(['Do you want to proceed?', '1. Yes']), null)
  // Not a question we know.
  assert.equal(detectPermissionPrompt(['What now?', '1. Yes', '2. No']), null)
  // Lots of output after an old prompt.
  assert.equal(detectPermissionPrompt([...BASH_PROMPT, 'a', 'b', 'c', 'd']), null)
  // A plain numbered list.
  assert.equal(detectPermissionPrompt(['Steps:', '1. Yes', '2. No']), null)
  assert.equal(detectPermissionPrompt([]), null)
})

test('images are pasted as their own paths first, then the text, then one Enter', () => {
  const P = (s: string) => `${PASTE_START}${s}${PASTE_END}`
  assert.deepEqual(encodeMessageWithImages('what is this?', ['C:\\p\\a.png']), [P('C:\\p\\a.png'), ' what is this?', '\r'])
  assert.deepEqual(encodeMessageWithImages('', ['C:\\p\\a.png', 'C:\\p\\b.png']), [P('C:\\p\\a.png'), P('C:\\p\\b.png'), '\r'])
  assert.deepEqual(encodeMessageWithImages('one\ntwo', ['/p/a.png']), [P('/p/a.png'), ' ', P('one\rtwo'), '\r'])
  assert.deepEqual(encodeMessageWithImages('hi', []), ['hi', '\r'])
})

test('spinnerOnScreen: the spinner word and tokens from real lines', async () => {
  const { spinnerOnScreen } = await import('../src/interaction/activity.ts')
  assert.deepEqual(spinnerOnScreen(['● Done.', '✽ Whisking… (24s · ↓ 1.6k tokens)', '  ⎿  Tip: drag images in', '', '────', '❯', '────']), { verb: 'Whisking…', tokens: '↓ 1.6k tokens' })
  assert.deepEqual(spinnerOnScreen(['· Herding… (5m 32s · ↓ 30.7k tokens)']), { verb: 'Herding…', tokens: '↓ 30.7k tokens' })
  assert.deepEqual(spinnerOnScreen(['✻ Thinking…']), { verb: 'Thinking…' })
  // Not a spinner: a bullet in the output, or a sentence that ends with an ellipsis.
  assert.equal(spinnerOnScreen(['● Reading the file…', '  - item one', '❯']), null)
  assert.equal(spinnerOnScreen(['· see the notes below for more details and context on this…']), null)
})

test('bangCommand: a single "! command" line is runnable', async () => {
  const { bangCommand } = await import('../src/nav/actions.ts')
  assert.equal(bangCommand('! qwick auth logout && qwick auth login'), '! qwick auth logout && qwick auth login')
  assert.equal(bangCommand('  !npm test\n'), '!npm test')
  assert.equal(bangCommand('npm test'), null)
  assert.equal(bangCommand('!'), null)
  assert.equal(bangCommand('! one\n! two'), null)
})

test('the text in the CLI input box, read from the screen', async () => {
  const { inputDraft } = await import('../src/interaction/draft.ts')
  const rule = '─'.repeat(40)
  assert.equal(inputDraft(['● Done.', '', rule, '❯ hello there', rule, '  ? for shortcuts']), 'hello there')
  assert.equal(inputDraft([rule, '> ', rule, '  ? for shortcuts']), '')
  assert.equal(inputDraft([rule, '❯ first line', '  second line', rule, '  auto mode on']), 'first line\nsecond line')
  // A dialog instead of the box: nothing to clear.
  assert.equal(inputDraft([rule, 'Switch model?', '', '❯ 1. Yes, switch to Sonnet 5.5', '  2. No, go back']), null)
  assert.equal(inputDraft(['no box at all']), null)
})
