import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChatItem } from '../src/transcript.ts'
import { detectPermissionPrompt } from '../src/interaction/prompt.ts'
import { renderScreen } from '../src/interaction/screen.ts'
import { cleanLabel, denyIndex, optionRole, promptSubject } from '../src/approvals/options.ts'
import { askSteps, canAmend, KEY, moveKeys, permissionSteps, fieldText, type Step } from '../src/approvals/keys.ts'
import { askOnScreen, askReviewOnScreen, emptyAnswers, isAnswered, parseAskInput, pick, questionOnScreen } from '../src/approvals/ask.ts'
import { runSteps } from '../src/approvals/driver.ts'
import { pendingInteraction, pendingTools } from '../src/approvals/pending.ts'
import { isWaiting, parseProcStatus } from '../src/approvals/status.ts'

const E = '\x1b'

// ------------------------------------------------------------------ fixtures (screens)

/** Claude Code 2.1 Bash permission (frame title, "Tab to amend" hint). */
const BASH_21 = [
  '● I will run the tests.',
  '',
  '╭─ Bash command ─────────────────────────────────────────────╮',
  '│                                                            │',
  '│   npm test -- --watch=false                                │',
  '│   Run the unit tests                                       │',
  '│                                                            │',
  '│ Do you want to proceed?                                    │',
  '│ ❯ 1. Yes                                                   │',
  "│   2. Yes, and don't ask again for npm test commands in     │",
  '│      C:\\proj                                               │',
  '│   3. No, and tell Claude what to do differently (esc)      │',
  '╰────────────────────────────────────────────────────────────╯',
  '  Esc to cancel · Tab to amend',
]

/** ExitPlanMode approval: several "Yes" variants, "No, keep planning", a text option. */
const PLAN_PROMPT = [
  ' Ready to code?',
  '',
  ' Here is Claude\'s plan:',
  ' # Add a cache',
  '',
  ' Would you like to proceed?',
  '',
  ' ❯ 1. Yes, and use auto mode',
  '   2. Yes, auto-accept edits',
  '   3. Yes, manually approve edits',
  '   4. No, keep planning',
  '   5. Tell Claude what to change',
  '',
  ' shift+tab to approve with this feedback · Esc to cancel',
]

/** Codex approval overlay (ratatui list). */
const CODEX_PROMPT = [
  '  Would you like to run the following command?',
  '',
  '  $ cargo test',
  '',
  '› 1. Yes, just this once (y)',
  "  2. Yes, and don't ask again for this command in this session (a)",
  '  3. No, and tell Codex what to do differently (esc)',
  '',
  '  Press enter to confirm or esc to cancel',
]

test('detects the Claude Code 2.1 framed prompt with hints and the cursor position', () => {
  const p = detectPermissionPrompt(BASH_21)
  assert.ok(p)
  assert.equal(p.question, 'Do you want to proceed?')
  assert.equal(p.options.length, 3)
  assert.equal(p.selectedIndex, 0)
  assert.ok(canAmend(p))
  assert.deepEqual(p.hints, ['Esc to cancel · Tab to amend'])
})

test('detects the plan approval prompt with a text option', () => {
  const p = detectPermissionPrompt(PLAN_PROMPT)
  assert.ok(p)
  assert.equal(p.question, 'Would you like to proceed?')
  assert.deepEqual(
    p.options.map((o) => optionRole(o.label)),
    ['allowAlways', 'allowAlways', 'allow', 'deny', 'text'],
  )
  assert.equal(canAmend(p), false)
})

test('detects the Codex approval prompt; labels lose their key hints', () => {
  const p = detectPermissionPrompt(CODEX_PROMPT)
  assert.ok(p)
  assert.equal(p.question, 'Would you like to run the following command?')
  assert.deepEqual(
    p.options.map((o) => cleanLabel(o.label)),
    ['Yes, just this once', "Yes, and don't ask again for this command in this session", 'No, and tell Codex what to do differently'],
  )
  assert.equal(denyIndex(p.options.map((o) => o.label)), 2)
})

test('ConPTY-style repaint (absolute positions, cursor-forward instead of spaces) still yields the prompt', () => {
  // Row by row with CUP + CUF, as ConPTY repaints a 12-row viewport.
  const rows = [' Bash command', '', '   rm -rf build', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No, and tell Claude what to do differently (esc)']
  let raw = `${E}[?25l${E}[2J`
  rows.forEach((r, i) => {
    const lead = r.length - r.trimStart().length
    raw += `${E}[${i + 3};1H${lead ? `${E}[${lead}C` : ''}${E}[1m${r.trimStart()}${E}[m${E}[K`
  })
  raw += `${E}[12;1H${E}[?25h`
  const p = detectPermissionPrompt(renderScreen(raw))
  assert.ok(p)
  assert.equal(p.title, 'Bash command')
  assert.deepEqual(p.detail, ['rm -rf build'])
  assert.equal(p.options[1].label, 'No, and tell Claude what to do differently (esc)')
})

test('a question the agent wrote in its reply (followed by the input box) is not a prompt', () => {
  const reply = ['● Do you want me to proceed?', '  1. Yes', '  2. No', '', '────────', '> ', '────────', '  ? for shortcuts']
  assert.equal(detectPermissionPrompt(reply), null)
})

// ------------------------------------------------------------------ options

test('optionRole classifies the known wordings', () => {
  assert.equal(optionRole('Yes'), 'allow')
  assert.equal(optionRole('Yes, just this once (y)'), 'allow')
  assert.equal(optionRole('Yes, allow all edits during this session (shift+tab)'), 'allowAlways')
  assert.equal(optionRole("Yes, and don't ask again for npm test commands"), 'allowAlways')
  assert.equal(optionRole('No'), 'deny')
  assert.equal(optionRole('No, keep planning'), 'deny')
  assert.equal(optionRole('No, and tell Claude what to do differently (esc)'), 'denyFeedback')
  assert.equal(optionRole('Deny, and tell Claude what to do differently (esc)'), 'denyFeedback')
  assert.equal(optionRole('Tell Claude what to change'), 'text')
  assert.equal(optionRole('Type something.'), 'text')
})

test('promptSubject from the pending tool call', () => {
  assert.deepEqual(promptSubject({ name: 'Bash', input: { command: 'npm test', description: 'Run tests' } }, ''), { kind: 'command', title: 'Run command', target: 'npm test', note: 'Run tests' })
  assert.equal(promptSubject({ name: 'Edit', input: { file_path: 'C:/p/a.ts' } }, '').kind, 'edit')
  assert.equal(promptSubject({ name: 'WebFetch', input: { url: 'https://x.dev' } }, '').target, 'https://x.dev')
  const mcp = promptSubject({ name: 'mcp__github__create_issue', input: {} }, '')
  assert.equal(mcp.title, 'Use create_issue')
  assert.equal(mcp.target, 'github (MCP server)')
  assert.equal(promptSubject(null, 'Network request outside of sandbox').kind, 'network')
})

// ------------------------------------------------------------------ permission keys

const keysOf = (steps: Step[]) => steps.filter((s) => s.t === 'key' || s.t === 'text' || s.t === 'message').map((s) => (s.t === 'message' ? `MSG:${s.text}` : s.t === 'text' ? `TXT:${s.data}` : s.data))

test('permissionSteps: a plain option is its digit', () => {
  const p = detectPermissionPrompt(BASH_21)!
  assert.deepEqual(keysOf(permissionSteps(p, { index: 0 })), ['1'])
  assert.deepEqual(keysOf(permissionSteps(p, { index: 2 })), ['3'])
  // "No, and tell…" without feedback: a plain No.
  assert.deepEqual(keysOf(permissionSteps(p, { index: 2, feedback: '  ' })), ['3'])
})

test('permissionSteps: feedback with "Tab to amend" moves to the option, Tab, types, Enter', () => {
  const p = detectPermissionPrompt(BASH_21)!
  assert.deepEqual(keysOf(permissionSteps(p, { index: 2, feedback: 'use pnpm\ninstead' })), [KEY.down, KEY.down, KEY.tab, 'TXT:use pnpm instead', KEY.enter])
})

test('permissionSteps: feedback without amend denies, waits for the dialog to close, then sends a message', () => {
  const p = detectPermissionPrompt(CODEX_PROMPT)!
  const steps = permissionSteps(p, { index: 2, feedback: 'run only the unit tests' })
  assert.deepEqual(keysOf(steps), ['3', 'MSG:run only the unit tests'])
  const until = steps.find((s) => s.t === 'until')
  assert.ok(until && until.t === 'until' && until.required)
  assert.equal(until.test(CODEX_PROMPT), false)
  assert.equal(until.test(['› ']), true)
})

test('permissionSteps: a text option focuses the field by digit, then types and submits', () => {
  const p = detectPermissionPrompt(PLAN_PROMPT)!
  assert.deepEqual(keysOf(permissionSteps(p, { index: 4, feedback: 'split step 2' })), ['5', 'TXT:split step 2', KEY.enter])
})

test('moveKeys and fieldText', () => {
  assert.deepEqual(moveKeys(2, 0), [
    { t: 'key', data: KEY.up },
    { t: 'key', data: KEY.up },
  ])
  assert.deepEqual(moveKeys(1, 1), [])
  assert.equal(fieldText(`a\r\nb${E}[201~\x07c`), 'a b[201~c')
})

// ------------------------------------------------------------------ AskUserQuestion

const ASK_INPUT = {
  questions: [
    {
      question: 'Which library should we use for dates?',
      header: 'Library',
      multiSelect: false,
      options: [
        { label: 'date-fns', description: 'Small, tree-shakable' },
        { label: 'dayjs', description: 'Tiny' },
      ],
    },
    {
      question: 'Which features do you want to enable?',
      header: 'Features',
      multiSelect: true,
      options: [
        { label: 'Caching', description: '' },
        { label: 'Retries', description: '' },
        { label: 'Logging', description: '' },
      ],
    },
  ],
}

test('parseAskInput, pick and isAnswered', () => {
  const qs = parseAskInput(ASK_INPUT)
  assert.equal(qs.length, 2)
  assert.equal(qs[1].multiSelect, true)
  let a = emptyAnswers(qs)
  assert.equal(isAnswered(a[0]), false)
  a[0] = pick(qs[0], a[0], 1)
  assert.deepEqual(a[0], { picked: [1], other: null })
  a[0] = pick(qs[0], a[0], -1)
  assert.deepEqual(a[0], { picked: [], other: '' })
  assert.equal(isAnswered(a[0]), false)
  a[1] = pick(qs[1], pick(qs[1], pick(qs[1], a[1], 2), 0), 2)
  assert.deepEqual(a[1].picked, [0])
})

test('askSteps: one single-select question is one digit (the TUI submits at once)', () => {
  const qs = parseAskInput({ questions: [ASK_INPUT.questions[0]] })
  assert.deepEqual(keysOf(askSteps(qs, [{ picked: [1], other: null }])), ['2'])
  // "Other": the digit after the options focuses the text field.
  assert.deepEqual(keysOf(askSteps(qs, [{ picked: [], other: 'luxon' }])), ['3', 'TXT:luxon', KEY.enter])
})

test('askSteps: options with previews need Enter after the digit', () => {
  const qs = parseAskInput({ questions: [{ ...ASK_INPUT.questions[0], options: [{ label: 'A', description: '', preview: '┌─┐' }, { label: 'B', description: '' }] }] })
  assert.deepEqual(keysOf(askSteps(qs, [{ picked: [0], other: null }])), ['1', KEY.enter])
})

test('askSteps: multi-select toggles by digit, walks down to Submit, and the review step is confirmed', () => {
  const qs = parseAskInput(ASK_INPUT)
  const steps = askSteps(qs, [
    { picked: [0], other: null },
    { picked: [0, 2], other: 'Metrics' },
  ])
  assert.deepEqual(keysOf(steps), ['1', '1', '3', KEY.down, KEY.down, KEY.down, 'TXT:Metrics', KEY.down, KEY.enter])
  // Waits for question 2 between the questions; Enter on the review step only when it shows.
  const until = steps.find((s) => s.t === 'until')
  assert.ok(until && until.t === 'until')
  assert.equal(until.test(['  Which features do you want to enable?', '  1. Caching']), true)
  const review = steps[steps.length - 1]
  assert.ok(review.t === 'if')
  assert.deepEqual(keysOf(review.then), [KEY.enter])
})

test('askOnScreen / questionOnScreen / askReviewOnScreen', () => {
  const qs = parseAskInput(ASK_INPUT)
  const screen = ['←  ☐ Library  ☐ Features  ✔ Submit  →', '', 'Which library should we use for', 'dates?', '', '❯ 1. date-fns', '     Small, tree-shakable', '  2. dayjs', '  3. Type something.']
  assert.equal(askOnScreen(screen, qs), true)
  assert.equal(questionOnScreen(screen, qs), 0)
  assert.equal(askOnScreen(['> ', '? for shortcuts'], qs), false)
  // The question text alone (e.g. echoed in the agent's reply) is not enough.
  assert.equal(askOnScreen(['● Which library should we use for dates? Let me ask.'], qs), false)
  assert.equal(askReviewOnScreen(['Review your answers', '', 'Ready to submit your answers?', '❯ 1. Submit answers', '  2. Cancel']), true)
})

// ------------------------------------------------------------------ driver

test('runSteps writes keys one by one, waits for the screen, and runs conditional steps', async () => {
  const writes: string[] = []
  const messages: string[] = []
  let screen = ['dialog']
  let t = 0
  const target = {
    write: async (d: string) => {
      writes.push(d)
      if (d === '1') screen = ['next question']
    },
    screen: () => screen,
    message: async (m: string) => void messages.push(m),
  }
  const steps: Step[] = [
    { t: 'key', data: '1' },
    { t: 'until', test: (s) => s[0] === 'next question', timeoutMs: 1000, label: 'q2', required: true },
    { t: 'if', test: (s) => s[0] === 'review', timeoutMs: 200, then: [{ t: 'key', data: KEY.enter }] },
    { t: 'text', data: '' },
    { t: 'message', text: 'hi' },
  ]
  const r = await runSteps(target, steps, { sleep: async (ms) => void (t += ms), now: () => t })
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(writes, ['1'])
  assert.deepEqual(messages, ['hi'])

  const fail = await runSteps(target, [{ t: 'until', test: () => false, timeoutMs: 300, label: 'the dialog to close', required: true }], { sleep: async (ms) => void (t += ms), now: () => t })
  assert.deepEqual(fail, { ok: false, error: 'The terminal did not show the dialog to close.' })
})

// ------------------------------------------------------------------ pending / process status

const tool = (id: string, name: string, result: null | { isError: boolean; text: string; images: string[] }, input: Record<string, unknown> = {}): ChatItem => ({ kind: 'tool', id, at: null, toolUseId: id, name, input, result })
const user = (id: string): ChatItem => ({ kind: 'user', id, at: null, text: 'go', images: [] })

test('pendingInteraction prefers a question or plan, ignores finished turns and earlier turns', () => {
  const done = { isError: false, text: 'ok', images: [] }
  assert.equal(pendingInteraction([user('u'), tool('a', 'Bash', done)]), null)
  assert.equal(pendingInteraction([user('u'), tool('a', 'Bash', null), { kind: 'assistant', id: 'x', at: null, text: 'done' }]), null)
  assert.equal(pendingInteraction([tool('old', 'Bash', null), user('u')]), null)
  assert.equal(pendingInteraction([user('u'), tool('a', 'Bash', null)])?.item.toolUseId, 'a')
  assert.equal(pendingInteraction([user('u'), tool('ag', 'Agent', null), tool('b', 'Edit', null)])?.item.name, 'Edit')
  assert.equal(pendingInteraction([user('u'), tool('ag', 'Agent', null), tool('q', 'AskUserQuestion', null)])?.kind, 'ask')
  assert.equal(pendingInteraction([user('u'), tool('p', 'ExitPlanMode', null)])?.kind, 'plan')
  assert.equal(pendingTools([user('u'), tool('a', 'Read', null), tool('b', 'Read', null)]).length, 2)
})

test('parseProcStatus reads Claude Code process registry status', () => {
  const s = parseProcStatus(JSON.stringify({ pid: 1, sessionId: 'x', status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 5 }))
  assert.deepEqual(s, { status: 'waiting', waitingFor: 'permission prompt', at: 5 })
  assert.equal(isWaiting(s), true)
  assert.equal(isWaiting(parseProcStatus('{"status":"busy"}')), false)
  assert.equal(parseProcStatus('nope'), null)
})

// Claude Code 2.1.321 after `/model sonnet` with a cached conversation (screen as in the terminal).
const MODEL_SWITCH = [
  '✻ Brewed for 2s · done 7:54 PM',
  '',
  '> /model sonnet',
  '────────────────────────────────────────────────────────────────────────',
  'Switch model?',
  'Your next response will be slower and use more tokens',
  '',
  'This conversation is cached for the current model. Switching to Sonnet',
  '5.5 means the full history gets re-read.',
  '',
  '❯ 1. Yes, switch to Sonnet 5.5',
  '  2. No, go back',
]

test('detects a titled confirmation dialog (Switch model?) with its body as paragraphs', () => {
  const p = detectPermissionPrompt(MODEL_SWITCH)
  assert.ok(p)
  assert.equal(p.form, 'dialog')
  assert.equal(p.title, 'Switch model?')
  assert.equal(p.question, '')
  assert.deepEqual(p.detail, [
    'Your next response will be slower and use more tokens',
    'This conversation is cached for the current model. Switching to Sonnet 5.5 means the full history gets re-read.',
  ])
  assert.deepEqual(p.options.map((o) => [o.key, o.label]), [['1', 'Yes, switch to Sonnet 5.5'], ['2', 'No, go back']])
  assert.equal(p.selectedIndex, 0)
})

test('a titled question in the reply followed by the input box is not a dialog', () => {
  const screen = [...MODEL_SWITCH.slice(0, -2), '  1. Yes, switch to Sonnet 5.5', '  2. No, go back', '', '────────────────', '> ', '  ? for shortcuts']
  assert.equal(detectPermissionPrompt(screen), null)
  // A permission prompt keeps its form.
  assert.equal(detectPermissionPrompt(BASH_21)?.form, 'permission')
})
