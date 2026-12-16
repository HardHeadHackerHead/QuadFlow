import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentName,
  answerExitCode,
  answerLocation,
  answerRelPath,
  answerReport,
  answerState,
  apiAtLeast,
  formatAnswerReport,
  isWaitingLive,
  MAX_ANSWER_BYTES,
  MAX_WAIT_SECONDS,
  nextAnswer,
  parseAnswerArgs,
  parseAnswerFile,
  parseWaiting,
  sameRoot,
  tellAgentText,
  waitForAnswer,
  waitingMarker,
  waitingRelPath,
  WAIT_GRACE_MS,
  type AnswerFile,
} from '../src/show/answer.ts'
import { formHelpers, type FieldLike } from '../src/show/form.ts'
import { bridgeScript, buildPageHtml, DEFAULT_TOKENS, readMessage, scriptJson } from '../src/show/page.ts'

const ID = '20261216-101500-ab12-pick-a-layout'
const T0 = new Date('2026-12-16T10:15:00.000Z')
const T1 = new Date('2026-12-16T10:16:00.000Z')

const ok = (r: ReturnType<typeof nextAnswer>) => {
  assert.ok(r.ok, r.ok ? '' : r.error)
  return r.ok ? r : (null as never)
}

test('answer file: revisions, drafts over a submitted answer keep it as final', () => {
  const d1 = ok(nextAnswer(null, 'draft', { a: 1 }, T0))
  assert.deepEqual(d1.file, { status: 'draft', revision: 1, updatedAt: T0.toISOString(), data: { a: 1 } })
  assert.equal(answerState(d1.file), 'draft')
  const s2 = ok(nextAnswer(d1.file, 'submitted', { a: 2 }, T1))
  assert.equal(s2.file.revision, 2)
  assert.equal(s2.file.final, undefined)
  assert.equal(answerState(s2.file), 'submitted')
  // Edit answer: a draft keeps the submitted one.
  const d3 = ok(nextAnswer(s2.file, 'draft', { a: 3 }, T1))
  assert.deepEqual(d3.file.final, { status: 'submitted', revision: 2, updatedAt: T1.toISOString(), data: { a: 2 } })
  assert.equal(answerState(d3.file), 'editing')
  const d4 = ok(nextAnswer(d3.file, 'draft', { a: 4 }, T1))
  assert.equal(d4.file.final?.revision, 2, 'a second draft keeps the same final')
  const s5 = ok(nextAnswer(d4.file, 'submitted', { a: 5 }, T1))
  assert.equal(s5.file.final, undefined)
  assert.equal(s5.file.revision, 5)
  const k = ok(nextAnswer(null, 'declined', undefined, T0))
  assert.deepEqual(k.file.data, null)
  assert.equal(answerState(k.file), 'declined')
  // Round trip through the file text.
  assert.deepEqual(parseAnswerFile(d3.text), d3.file)
  assert.ok(d3.text.endsWith('\n'))
})

test('answer file: size cap, non-JSON data, invalid files', () => {
  const big = 'x'.repeat(MAX_ANSWER_BYTES)
  const r = nextAnswer(null, 'submitted', { big })
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.error, /too large to save .* at most 1 MB/)
  const cyc: Record<string, unknown> = {}
  cyc.self = cyc
  assert.equal(nextAnswer(null, 'draft', cyc).ok, false)
  assert.equal(nextAnswer(null, 'draft', { ok: 'é'.repeat(1000) }).ok, true)
  for (const t of [null, '', 'nope', '[]', '{"status":"maybe","revision":1}', '{"status":"draft"}', '{"status":"draft","revision":"1"}'])
    assert.equal(parseAnswerFile(t), null, String(t))
  // A final on a non-draft is ignored.
  assert.equal(parseAnswerFile('{"status":"submitted","revision":2,"data":1,"final":{"status":"submitted","revision":1}}')?.final, undefined)
  assert.equal(answerRelPath(ID), `renders/${ID}.answer.json`)
  assert.equal(waitingRelPath(ID), `renders/${ID}.waiting.json`)
})

test('answer report: what `show answer` prints and its exit code', () => {
  const none = answerReport(ID, 'Pick a layout', null)
  assert.deepEqual(none, { id: ID, title: 'Pick a layout', answered: false, status: 'none', revision: null, updatedAt: null })
  assert.equal(answerExitCode(none), 3)
  assert.match(formatAnswerReport(none), /No answer to "Pick a layout" \(.*\) yet\./)

  const draft = ok(nextAnswer(null, 'draft', { layout: 'b' }, T0)).file
  const rd = answerReport(ID, 'P', draft)
  assert.equal(rd.status, 'draft')
  assert.equal(rd.data, undefined, 'a draft is not the answer')
  assert.equal(answerExitCode(rd), 3)
  assert.match(formatAnswerReport(rd), /add --draft to see it/)
  const rdd = answerReport(ID, 'P', draft, { draft: true })
  assert.deepEqual(rdd.draft, { revision: 1, updatedAt: T0.toISOString(), data: { layout: 'b' } })
  assert.match(formatAnswerReport(rdd), /Draft \(not submitted\), revision 1/)

  const sub = ok(nextAnswer(draft, 'submitted', { layout: 'c' }, T1)).file
  const rs = answerReport(ID, 'P', sub)
  assert.equal(rs.answered, true)
  assert.deepEqual(rs.data, { layout: 'c' })
  assert.equal(answerExitCode(rs), 0)
  assert.match(formatAnswerReport(rs), /Answer to "P" .* revision 2, .*:\n\{\n  "layout": "c"\n\}/)

  const editing = ok(nextAnswer(sub, 'draft', { layout: 'd' }, T1)).file
  const re = answerReport(ID, 'P', editing)
  assert.deepEqual([re.answered, re.status, re.revision, re.editing, re.data], [true, 'submitted', 2, true, { layout: 'c' }])
  assert.match(formatAnswerReport(re), /changing this answer/)

  const skipped = answerReport(ID, 'P', ok(nextAnswer(null, 'declined', null, T0)).file)
  assert.deepEqual([skipped.answered, skipped.status, answerExitCode(skipped)], [true, 'declined', 0])
  assert.match(formatAnswerReport(skipped), /skipped/)

  const timed = { ...none, timedOut: true, waitedSeconds: 300 }
  assert.match(formatAnswerReport(timed), /No answer to .* after 300 s\.\nDo not wait again/)
  assert.equal(tellAgentText('Pick a layout', ID), `I answered "Pick a layout" (show ${ID})`)
})

test('parseAnswerArgs', () => {
  assert.deepEqual(parseAnswerArgs([ID]), { ok: true, args: { id: ID, wait: null, waitCapped: false, draft: false } })
  assert.deepEqual(parseAnswerArgs([ID, '--wait', '300', '--draft']), { ok: true, args: { id: ID, wait: 300, waitCapped: false, draft: true } })
  assert.deepEqual(parseAnswerArgs(['--wait=2.5', ID]), { ok: true, args: { id: ID, wait: 2.5, waitCapped: false, draft: false } })
  assert.deepEqual(parseAnswerArgs([ID, '--wait', '9999']), { ok: true, args: { id: ID, wait: MAX_WAIT_SECONDS, waitCapped: true, draft: false } })
  assert.deepEqual(parseAnswerArgs(['-h']), { ok: false, help: true })
  for (const [argv, re] of [
    [[], /missing <id>/],
    [[ID, '--wait'], /needs a number/],
    [[ID, '--wait', 'soon'], /not a number/],
    [[ID, '--wait', '-5'], /not a number/],
    [[ID, 'other'], /one page id/],
    [[ID, '--nope'], /unknown option/],
  ] as const)
    assert.match((parseAnswerArgs([...argv]) as { error: string }).error, re, argv.join(' '))
})

test('waitForAnswer: returns on submit or skip, keeps waiting through drafts, times out', async () => {
  let clock = 0
  const now = () => clock
  const sleep = async (ms: number) => {
    clock += ms
  }
  const seq = (files: (AnswerFile | null)[]) => {
    let i = 0
    return async () => files[Math.min(i++, files.length - 1)]
  }
  const draft = ok(nextAnswer(null, 'draft', 1, T0)).file
  const sub = ok(nextAnswer(draft, 'submitted', 2, T0)).file
  const editing = ok(nextAnswer(sub, 'draft', 3, T0)).file

  let r = await waitForAnswer({ read: seq([null, draft, draft, sub]), timeoutMs: 10_000, now, sleep })
  assert.deepEqual([r.timedOut, r.file?.status, clock], [false, 'submitted', 1500])

  clock = 0
  r = await waitForAnswer({ read: seq([null]), timeoutMs: 1200, now, sleep })
  assert.deepEqual([r.timedOut, r.file, clock], [true, null, 1200])

  // Editing a submitted answer: wait for the new submit.
  clock = 0
  r = await waitForAnswer({ read: seq([editing]), timeoutMs: 1000, now, sleep })
  assert.equal(r.timedOut, true)
  assert.equal(answerReport(ID, 'P', r.file).answered, true, 'the earlier answer still counts after the wait')

  clock = 0
  const skipped = ok(nextAnswer(null, 'declined', null, T0)).file
  r = await waitForAnswer({ read: seq([skipped]), timeoutMs: 1000, now, sleep })
  assert.deepEqual([r.timedOut, clock], [false, 0])

  // The shell that started the wait was killed: stop at the next poll, without an answer.
  clock = 0
  let calls = 0
  r = await waitForAnswer({ read: seq([null]), timeoutMs: 10_000, now, sleep, alive: () => ++calls < 3 })
  assert.deepEqual([r.timedOut, r.abandoned, clock], [false, true, 1000])
})

test('waiting marker: live until expiry or its process is gone', () => {
  const m = waitingMarker(ID, 'P', 4242, 300, 1000)
  assert.equal(m.expiresAt, 1000 + 300_000 + WAIT_GRACE_MS)
  assert.deepEqual(parseWaiting(JSON.stringify({ ...m, attention: true })), { ...m, attention: true })
  assert.equal(parseWaiting('{"pid":"x","expiresAt":1}'), null)
  assert.equal(parseWaiting('junk'), null)
  assert.equal(isWaitingLive(m, 2000), true)
  assert.equal(isWaitingLive(m, m.expiresAt), false, 'expired')
  assert.equal(isWaitingLive(m, 2000, () => false), false, 'dead process')
  assert.equal(isWaitingLive(m, 2000, () => undefined), true, 'unknown: expiry decides')
  assert.equal(isWaitingLive(null, 0), false)
})

test('answerLocation: next to the render; worktree renders need API 1.11 to answer', () => {
  const env = { projectRoot: 'C:\\p' }
  assert.deepEqual(answerLocation(null, { scope: 'projectPluginLocal', rel: `renders/${ID}.html` }, env, true), {
    scope: 'projectPluginLocal',
    dir: 'renders',
    projectRoot: 'C:\\p',
    guardRoot: null,
    readOnly: null,
  })
  // Older host: active project only, guarded.
  const old = answerLocation(null, { scope: 'projectPluginLocal', rel: `renders/${ID}.html` }, env, false)
  assert.deepEqual([old.projectRoot, old.guardRoot], [null, 'C:\\p'])
  // A worktree's own data folder, read through the home scope.
  const file = `C:\\p\\.claude\\worktrees\\w1\\.quadflow-dev\\local\\plugins\\agent-chat\\renders\\${ID}.html`
  const home = { scope: 'home', rel: `p/.claude/worktrees/w1/.quadflow-dev/local/plugins/agent-chat/renders/${ID}.html` }
  assert.deepEqual(answerLocation(file, home, env, true), { scope: 'projectPluginLocal', dir: 'renders', projectRoot: 'C:\\p\\.claude\\worktrees\\w1', guardRoot: null, readOnly: null })
  const ro = answerLocation(file, home, env, false)
  assert.equal(ro.scope, 'home')
  assert.equal(ro.dir, 'p/.claude/worktrees/w1/.quadflow-dev/local/plugins/agent-chat/renders')
  assert.match(ro.readOnly ?? '', /plugin API 1\.11/)
  assert.ok(sameRoot('C:\\P\\', 'c:/p'))
  assert.ok(!sameRoot('/home/a', '/home/A'))
  assert.ok(!sameRoot(null, 'x'))
  assert.ok(apiAtLeast('1.11.0', '1.11.0') && apiAtLeast('1.12.0', '1.11.0') && apiAtLeast('2.0.0', '1.11.0'))
  assert.ok(!apiAtLeast('1.10.0', '1.11.0') && !apiAtLeast(undefined, '1.11.0'))
})

test('agentName from the environment', () => {
  assert.equal(agentName({ CLAUDECODE: '1' }), 'Claude')
  assert.equal(agentName({ CODEX_SANDBOX: 'seatbelt' }), 'Codex')
  assert.equal(agentName({}), 'An agent')
})

// ---- form capture / restore -------------------------------------------------------------------

const input = (name: string, type = 'text', value = '', checked = false): FieldLike => ({ name, type, tagName: 'INPUT', value, checked })
const select = (name: string, values: string[], selected: string[], multiple = false): FieldLike => ({
  name,
  tagName: 'SELECT',
  value: selected[0] ?? '',
  multiple,
  options: values.map((v) => ({ value: v, selected: selected.includes(v) })),
})

test('form capture: the documented shapes', () => {
  const { capture } = formHelpers()
  const fields = [
    input('name', 'text', 'Ada'),
    { name: 'notes', tagName: 'TEXTAREA', value: 'hi' },
    input('size', 'radio', 's'),
    input('size', 'radio', 'm', true),
    input('none', 'radio', 'a'),
    input('agree', 'checkbox', 'on', true),
    input('tags', 'checkbox', 'red', true),
    input('tags', 'checkbox', 'blue'),
    input('tags', 'checkbox', 'green', true),
    input('only[]', 'checkbox', 'x', true),
    select('color', ['r', 'g'], ['g']),
    select('many', ['a', 'b', 'c'], ['a', 'c'], true),
    input('dup', 'text', '1'),
    input('dup', 'text', '2'),
    input('secret', 'password', 'pw'),
    input('upload', 'file', 'C:\\fakepath\\x'),
    input('go', 'submit', 'Send'),
    { ...input('off', 'text', 'x'), disabled: true },
    input('', 'text', 'no name'),
  ]
  assert.deepEqual(capture(fields), {
    name: 'Ada',
    notes: 'hi',
    size: 'm',
    none: null,
    agree: true,
    tags: ['red', 'green'],
    only: ['x'],
    color: 'g',
    many: ['a', 'c'],
    dup: ['1', '2'],
  })
})

test('form restore: fills fields back from a saved answer', () => {
  const { capture, restore } = formHelpers()
  const fields = [
    input('name'),
    input('size', 'radio', 's'),
    input('size', 'radio', 'm'),
    input('agree', 'checkbox', 'on'),
    input('tags', 'checkbox', 'red'),
    input('tags', 'checkbox', 'blue'),
    select('many', ['a', 'b', 'c'], [], true),
    input('dup'),
    input('dup'),
    input('n', 'number'),
    input('keep', 'text', 'untouched'),
  ]
  const data = { name: 'Ada', size: 'm', agree: true, tags: ['blue'], many: ['b', 'c'], dup: ['1', '2'], n: 42, other: 'ignored' }
  assert.equal(restore(fields, data), 10)
  const got = capture(fields)
  assert.deepEqual(got, { name: 'Ada', size: 'm', agree: true, tags: ['blue'], many: ['b', 'c'], dup: ['1', '2'], n: '42', keep: 'untouched' })
  assert.equal(restore(fields, null), 0)
  assert.equal(restore(fields, [1, 2]), 0)
  // Single checkbox from a string answer, radio cleared by null.
  restore(fields, { agree: 'on', size: null })
  assert.deepEqual([fields[3].checked, fields[1].checked, fields[2].checked], [true, false, false])
})

// ---- the page bridge ------------------------------------------------------------------------------

test('bridgeScript: valid JS with the answer API and the saved answer embedded safely', () => {
  const init = { answer: { status: 'draft' as const, revision: 3, data: { note: '</script><b>' } }, editing: false, scrollY: 120, readOnly: null }
  const src = bridgeScript('dark', 1600, init)
  assert.doesNotThrow(() => new Function(src))
  assert.ok(!src.includes('</script'), 'cannot close the script tag')
  for (const k of ['window.qf=', "type:'answer-save'", 'qf:answer', 'qf:edit', 'qfCapture', 'qfRestore', "type:'uses-answers'", "type:'scroll'"]) assert.ok(src.includes(k), k)
  assert.equal(JSON.parse(scriptJson('a\u2028b</x>').replace(/\\u003c/g, '<')), 'a\u2028b</x>')
  const doc = buildPageHtml('<form><input name="a"></form>', 'light', DEFAULT_TOKENS.light, 1600, init)
  assert.ok(doc.includes('"scrollY":120'))
})

test('readMessage: the answer messages', () => {
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'uses-answers' }), { type: 'uses-answers' })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'answer-save', req: 2, status: 'submitted', data: { a: 1 } }), { type: 'answer-save', req: 2, status: 'submitted', data: { a: 1 } })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'answer-save', req: 2, status: 'declined' }), { type: 'answer-save', req: 2, status: 'declined', data: null })
  assert.equal(readMessage({ __qfRender: 1, type: 'answer-save', req: 2, status: 'final', data: 1 }), null)
  assert.equal(readMessage({ __qfRender: 1, type: 'answer-save', req: '2', status: 'draft' }), null)
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'scroll', y: -4 }), { type: 'scroll', y: 0 })
  assert.equal(readMessage({ __qfRender: 1, type: 'scroll', y: NaN }), null)
})
