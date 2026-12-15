import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAskScreen, type ScreenQuestion } from '../src/approvals/ask.ts'
import { KEY, screenAskSteps, reviewSteps, type Step } from '../src/approvals/keys.ts'
import { runSteps } from '../src/approvals/driver.ts'

// Screens captured from Claude Code 2.1.321 (AskUserQuestion with two questions).

const SINGLE = [
  '  ⎿  Allowed by auto mode',
  '────────────────────────────────────────────────────────────────────────',
  '←  ☐ Single  ☐ Multi  ✓ Submit  →',
  '',
  '│ Capture test, step 1: first turn on Settings and keep the terminal visible. Then',
  '│ wait ~5 s on each screen of this dialog before answering. Pick anything here.',
  '',
  '❯ 1. Alpha option',
  '     First option, with a description line.',
  '  2. Beta option',
  '     Second option, with a description line.',
  '  3. Gamma option',
  '     Third option.',
  '  4. Type something.',
  '────────────────────────────────────────────────────────────────────────',
  '  5. Chat about this',
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
]

const MULTI = [
  '────────────────────────────────────────────────────────────────────────',
  '←  ☒ Single  ☐ Multi  ✓ Submit  →',
  '',
  '│ Capture test, step 2 (multiple choice): tick two of these.',
  '',
  '❯ 1. [ ] Red',
  '        First checkbox.',
  '  2. [✔] Green',
  '        Second checkbox.',
  '  3. [ ] Blue',
  '        Third checkbox.',
  '  4. [ ] Type something',
  '     Submit',
  '────────────────────────────────────────────────────────────────────────',
  '  5. Chat about this',
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
]

const REVIEW = [
  '←  ☒ Single  ☒ Multi  ✓ Submit  →',
  '',
  'Review your answers',
  '',
  ' │ ● Capture test, step 1: first turn on Settings and keep the terminal visible.',
  ' │   Then wait ~5 s on each screen of this dialog before answering.',
  '   → Alpha option',
  ' │ ● Capture test, step 2 (multiple choice): tick two of these.',
  '   → Red, Green',
  '',
  'Ready to submit your answers?',
  '',
  '❯ 1. Submit answers',
  '  2. Cancel',
]

test('parseAskScreen: single-select question with tabs', () => {
  const s = parseAskScreen(SINGLE)
  assert.ok(s && s.kind === 'question')
  assert.equal(
    s.question.question,
    'Capture test, step 1: first turn on Settings and keep the terminal visible. Then wait ~5 s on each screen of this dialog before answering. Pick anything here.',
  )
  assert.equal(s.question.multiSelect, false)
  assert.deepEqual(
    s.question.options.map((o) => [o.label, o.description]),
    [
      ['Alpha option', 'First option, with a description line.'],
      ['Beta option', 'Second option, with a description line.'],
      ['Gamma option', 'Third option.'],
    ],
  )
  assert.deepEqual(s.tabs, [
    { label: 'Single', done: false },
    { label: 'Multi', done: false },
  ])
  assert.equal(s.cursor, 0)
  assert.equal(s.chatNumber, 5)
  assert.equal(s.question.header, 'Single')
})

test('parseAskScreen: multi-select with ticked boxes and the Submit button', () => {
  const s = parseAskScreen(MULTI) as ScreenQuestion
  assert.equal(s.kind, 'question')
  assert.equal(s.question.multiSelect, true)
  assert.deepEqual(s.question.options.map((o) => o.label), ['Red', 'Green', 'Blue'])
  assert.deepEqual(s.checked, [false, true, false])
  assert.equal(s.action, 'Submit')
  assert.equal(s.question.header, 'Multi')
  assert.deepEqual(s.tabs.map((t) => t.done), [true, false])
})

test('parseAskScreen: the cursor on the Submit button', () => {
  const lines = MULTI.map((l) => (l === '❯ 1. [ ] Red' ? '  1. [ ] Red' : l === '     Submit' ? '   ❯ Submit' : l))
  const s = parseAskScreen(lines) as ScreenQuestion
  assert.equal(s.cursor, 4)
})

test('parseAskScreen: the review step', () => {
  const s = parseAskScreen(REVIEW)
  assert.ok(s && s.kind === 'review')
  assert.deepEqual(s.items, [
    {
      question: 'Capture test, step 1: first turn on Settings and keep the terminal visible. Then wait ~5 s on each screen of this dialog before answering.',
      answer: 'Alpha option',
    },
    { question: 'Capture test, step 2 (multiple choice): tick two of these.', answer: 'Red, Green' },
  ])
  assert.equal(s.incomplete, false)
})

test('parseAskScreen: no dialog, and a dialog without its options, give null', () => {
  assert.equal(parseAskScreen(['● Done.', '', '> ']), null)
  assert.equal(parseAskScreen(['Talk about it: 5. Chat about this']), null)
  assert.equal(parseAskScreen(['  5. Chat about this']), null)
})

test('parseAskScreen: the key changes when the dialog moves on', () => {
  const a = parseAskScreen(SINGLE)!
  const b = parseAskScreen(MULTI)!
  assert.notEqual(a.key, b.key)
  assert.equal(parseAskScreen([...SINGLE])!.key, a.key)
})

const keys = (steps: Step[]) => steps.filter((s): s is Extract<Step, { t: 'key' | 'text' }> => s.t === 'key' || s.t === 'text').map((s) => s.data)

test('screenAskSteps: single-select digit, and Other', () => {
  const s = parseAskScreen(SINGLE) as ScreenQuestion
  assert.deepEqual(keys(screenAskSteps(s, { picked: [1], other: null })), ['2'])
  assert.deepEqual(keys(screenAskSteps(s, { picked: [], other: 'my own\nanswer' })), ['4', 'my own answer', KEY.enter])
  assert.deepEqual(reviewSteps(true), [{ t: 'key', data: '1' }])
})

test('screenAskSteps: multi-select toggles only what differs, then walks to Submit from the cursor', async () => {
  const s = parseAskScreen(MULTI) as ScreenQuestion
  // Want Red + Blue: Green (ticked) off, Red and Blue on.
  const steps = screenAskSteps(s, { picked: [0, 2], other: null })
  const written: string[] = []
  // After the digits the cursor sits on row 3 (Blue).
  const after = MULTI.map((l) => (l === '❯ 1. [ ] Red' ? '  1. [✔] Red' : l === '  3. [ ] Blue' ? '❯ 3. [✔] Blue' : l))
  const r = await runSteps({ write: async (d) => void written.push(d), screen: () => after, message: async () => {} }, steps, { sleep: async () => {} })
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(written, ['1', '2', '3', KEY.down, KEY.down, KEY.enter])
})

test('screenAskSteps: multi-select with Other text', async () => {
  const s = parseAskScreen(MULTI) as ScreenQuestion
  const steps = screenAskSteps(s, { picked: [1], other: 'Purple' })
  const written: string[] = []
  const r = await runSteps({ write: async (d) => void written.push(d), screen: () => MULTI, message: async () => {} }, steps, { sleep: async () => {} })
  assert.deepEqual(r, { ok: true })
  // Nothing to toggle (Green is ticked); cursor 0 → Other (3 down), type, → Submit, Enter.
  assert.deepEqual(written, [KEY.down, KEY.down, KEY.down, 'Purple', KEY.down, KEY.enter])
})

import { renderScreen, MARK_START, MARK_END, stripMarks } from '../src/interaction/screen.ts'
import { tabSteps } from '../src/approvals/keys.ts'

const E = '\x1b'

test('renderScreen marks: highlighted runs are wrapped, plain output unchanged', () => {
  const raw = `←  ☐ Single  ${E}[7m☐ Multi${E}[27m  ✓ Submit  →\r\nplain ${E}[48;5;61mbg${E}[0m text`
  const marked = renderScreen(raw, { marks: true })
  assert.equal(marked[0], `←  ☐ Single  ${MARK_START}☐ Multi${MARK_END}  ✓ Submit  →`)
  assert.equal(marked[1], `plain ${MARK_START}bg${MARK_END} text`)
  assert.deepEqual(marked.map(stripMarks), renderScreen(raw))
  // Erasing a line also drops its highlight.
  assert.deepEqual(renderScreen(`${E}[7mabc${E}[0m\r${E}[2Kxyz`, { marks: true }), ['xyz'])
})

test('parseAskScreen: the highlighted tab is the current one', () => {
  const lines = [...MULTI]
  // The dialog sits on the first tab although it was answered already.
  lines[1] = `←  ${MARK_START}☒ Single${MARK_END}  ☐ Multi  ✓ Submit  →`
  const s = parseAskScreen(lines) as ScreenQuestion
  assert.equal(s.current, 0)
  assert.equal(s.question.header, 'Single')
  lines[1] = `←  ☒ Single  ${MARK_START}☐ Multi${MARK_END}  ✓ Submit  →`
  assert.equal((parseAskScreen(lines) as ScreenQuestion).current, 1)
  // No highlight known: the first tab not answered.
  assert.equal((parseAskScreen(MULTI) as ScreenQuestion).current, 1)
})

test('tabSteps: arrows between tabs', () => {
  assert.deepEqual(keys(tabSteps(0, 2)), [KEY.right, KEY.right])
  assert.deepEqual(keys(tabSteps(2, 1)), [KEY.left])
})

import { inferCols } from '../src/interaction/screen.ts'

test('inferCols + wrap: ConPTY rows that fill the width continue on the next row', () => {
  const rule = '─'.repeat(30)
  // A full-width rule, then the next row's text with no line break (ConPTY relies on autowrap).
  const raw = `${E}[1;1H${rule}☐ Capture${E}[3;1H${rule}  2. Next`
  assert.equal(inferCols(raw), 30)
  assert.deepEqual(renderScreen(raw, { cols: inferCols(raw) }), [rule, '☐ Capture', rule, '  2. Next'])
  assert.equal(inferCols('no rules here'), Infinity)
})

import { chatAboutSteps, previewCursorSteps } from '../src/approvals/keys.ts'

// The preview layout (options with previews), as captured from Claude Code 2.1.321.
const PREVIEW = [
  '────────────────────────────────────────────────────────────────────────',
  ` ${MARK_START}☐ Preview${MARK_END}`,
  '',
  '│ Preview capture: this question has previews, so the CLI shows a side-by-side layout. Wait',
  '│ ~10 seconds, then answer there.',
  '',
  '❯ 1. Compact layout           ┌──────────────────────────────┐',
  '  2. Wide layout              │                              │',
  '  3. Code sample              │  ┌──────────────┐            │',
  '                              │  │ Header       │            │',
  '                              │  ├──────────────┤            │',
  '                              │  │ • item one   │            │',
  '                              │  │ • item two   │            │',
  '                              │  └──────────────┘            │',
  '                              │                              │',
  '                              └──────────────────────────────┘',
  '',
  '                                 Notes: press n to add notes',
  '',
  '────────────────────────────────────────────────────────────────────────',
  '  Chat about this',
  '',
  'Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel',
]

test('parseAskScreen: the preview layout', () => {
  const s = parseAskScreen(PREVIEW) as ScreenQuestion
  assert.equal(s?.kind, 'question')
  assert.equal(s.layout, 'preview')
  assert.equal(s.question.question, 'Preview capture: this question has previews, so the CLI shows a side-by-side layout. Wait ~10 seconds, then answer there.')
  assert.deepEqual(s.question.options.map((o) => o.label), ['Compact layout', 'Wide layout', 'Code sample'])
  assert.equal(s.cursor, 0)
  assert.equal(s.chatNumber, null)
  assert.deepEqual(s.tabs, [{ label: 'Preview', done: false }])
  assert.equal(s.question.header, 'Preview')
  assert.deepEqual(s.preview, {
    index: 0,
    text: ['┌──────────────┐', '│ Header       │', '├──────────────┤', '│ • item one   │', '│ • item two   │', '└──────────────┘'].join('\n'),
  })
})

test('preview layout keys: digit then Enter; clicking only moves the cursor; Chat walks down', async () => {
  const s = parseAskScreen(PREVIEW) as ScreenQuestion
  assert.deepEqual(keys(screenAskSteps(s, { picked: [2], other: null })), ['3', KEY.enter])
  assert.deepEqual(keys(previewCursorSteps(1)), ['2'])
  const written: string[] = []
  await runSteps({ write: async (d) => void written.push(d), screen: () => PREVIEW, message: async () => {} }, chatAboutSteps(s), { sleep: async () => {} })
  assert.deepEqual(written, [KEY.down, KEY.down, KEY.down, KEY.enter])
})

import { parseAnswers } from '../src/rows/toolData.ts'

test('parseAnswers: an option with a preview gives its label', () => {
  const qs = [{ question: 'Pick?', header: '', multiSelect: false, options: [{ label: 'Code snippet', description: '' }] }]
  const text = 'User has answered your questions: "Pick?"="Code snippet" selected preview:\nconst answer = 42\nconsole.log(answer). You can now continue with these answers in mind.'
  assert.equal(parseAnswers(text, qs as never).get('Pick?'), 'Code snippet')
})
