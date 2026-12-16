import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { formHelpers } from '../src/show/form.ts'
import { assetsFrom } from '../src/show/kit/files.ts'
import { bridgeScript, buildPageHtml, DEFAULT_TOKENS, readMessage, usesKit, type PageAssets } from '../src/show/page.ts'
import { afterAnswer, agentReads, agentWaits, answerCalls, answeredRevision, NO_READS } from '../src/show/reads.ts'

const kitFile = (name: string) => readFileSync(new URL(`../src/show/kit/${name}`, import.meta.url), 'utf8')
/** The assets exactly as the chat injects them (kit/files.ts order, `lean`ed). */
const ASSETS: PageAssets = assetsFrom(kitFile)
const KIT_JS = ASSETS.kitJs

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
function kit(): Any {
  let out: Any = null
  // eslint-disable-next-line no-new-func
  new Function('QF_KIT_EXPORT', kitFile('core.js'))((k: Any) => (out = k))
  return out
}
function forms(): Any {
  let out: Any = null
  // eslint-disable-next-line no-new-func
  new Function('QF_FORMS_EXPORT', kitFile('forms.js'))((k: Any) => (out = k))
  return out
}

test('every kit script parses (as injected) and the bridge with forms.js parses', () => {
  // eslint-disable-next-line no-new-func
  assert.doesNotThrow(() => new Function(KIT_JS))
  // eslint-disable-next-line no-new-func
  assert.doesNotThrow(() => new Function(bridgeScript('dark', 1600, undefined, ASSETS.formsJs)))
})

test('choice groups: style by content, forced style wins', () => {
  const s = forms().choiceStyle
  const g = (o: Record<string, unknown>) => s({ type: 'radio', count: 3, maxLen: 8, hasDesc: false, forced: null, ...o })
  assert.equal(g({}), 'segmented')
  assert.equal(g({ type: 'checkbox' }), 'pills')
  assert.equal(g({ count: 5, maxLen: 22 }), 'segmented')
  assert.equal(g({ count: 6 }), 'list', 'six short options are a list')
  assert.equal(g({ maxLen: 40 }), 'list', 'long labels are a list')
  assert.equal(g({ hasDesc: true }), 'cards')
  assert.equal(g({ hasDesc: true, count: 9 }), 'list', 'many described options are a list')
  assert.equal(g({ count: 12 }), 'list')
  assert.equal(g({ count: 1 }), null, 'a lone checkbox keeps its look')
  assert.equal(g({ forced: 'cards' }), 'cards')
  assert.equal(g({ forced: 'pills', count: 9 }), 'pills')
  assert.equal(g({ forced: 'bogus' }), 'segmented')
})

test('choice groups: descriptions, code, long or multi-line labels are never segmented or pills', () => {
  const f = forms()
  const g = (o: Record<string, unknown>) => ({ type: 'radio', count: 3, maxLen: 8, hasDesc: false, descLen: 0, hasCode: false, multiline: false, forced: null, ...o })
  for (const type of ['radio', 'checkbox']) {
    // Long descriptions with code (the "Show docs in CLAUDE.md" page): cards, one per row.
    const docs = g({ type, maxLen: 16, hasDesc: true, descLen: 150, hasCode: true })
    assert.equal(f.choiceStyle(docs), 'cards')
    assert.equal(f.choiceWide(docs), true, 'long descriptions stack')
    // Short descriptions stay side by side.
    const short = g({ type, maxLen: 14, hasDesc: true, descLen: 42 })
    assert.equal(f.choiceStyle(short), 'cards')
    assert.equal(f.choiceWide(short), false)
    // Code in a short label: a list, not pills.
    assert.equal(f.choiceStyle(g({ type, count: 2, maxLen: 12, hasCode: true })), 'list')
    // Long label text (> 40 chars), and anything over 22: a list.
    assert.equal(f.choiceStyle(g({ type, count: 2, maxLen: 72 })), 'list')
    assert.equal(f.choiceStyle(g({ type, count: 2, maxLen: 41 })), 'list')
    assert.equal(f.choiceStyle(g({ type, count: 2, maxLen: 23 })), 'list')
    // Several lines in a label.
    assert.equal(f.choiceStyle(g({ type, maxLen: 10, multiline: true })), 'list')
    // Short one-line labels keep the compact styles.
    assert.equal(f.choiceStyle(g({ type, maxLen: 22 })), type === 'radio' ? 'segmented' : 'pills')
  }
  assert.equal(f.choiceWide(g({ hasDesc: true, maxLen: 40 })), true, 'long titles stack')
  assert.equal(f.choiceWide(g({ hasDesc: true, multiline: true })), true)
})

test('choice labels keep the spaces around inline code (text in one inline span)', () => {
  const css = kitFile('forms.css')
  const js = kitFile('forms.js')
  assert.match(js, /function qfWrapOpt\(l\)/)
  assert.match(js, /qfWrapOpt\(labels\[i\]\)/, 'every choice label is wrapped, whatever its style')
  // The hidden inputs of cards / pills / segmented stay invisible when the answered page disables them.
  assert.match(css, /\.qf-opt > input\):disabled \{ opacity: 0/)
  assert.doesNotMatch(css, /qf-good/, 'no status colour on the form')
})

test('kit data: series in every accepted shape', () => {
  const K = kit()
  assert.deepEqual(K.series({ labels: ['a', 'b'], series: [{ name: 'X', values: [1, '2'] }] }), { labels: ['a', 'b'], series: [{ name: 'X', values: [1, 2] }] })
  assert.deepEqual(K.series({ Mon: 3, Tue: 5 }), { labels: ['Mon', 'Tue'], series: [{ name: '', values: [3, 5] }] })
  assert.deepEqual(K.series({ data: { a: 1 } }).labels, ['a'])
  assert.deepEqual(K.series([{ label: 'a', value: 1 }, { label: 'b', value: 2 }]), { labels: ['a', 'b'], series: [{ name: '', values: [1, 2] }] })
  const multi = K.series([{ label: 'Q1', web: 1, app: 2 }])
  assert.deepEqual(multi.series.map((s: Any) => s.name), ['web', 'app'])
  assert.deepEqual(K.series({ values: [4, 5, 6] }).labels, ['1', '2', '3'], 'labels are filled in')
  assert.deepEqual(K.series(null), { labels: [], series: [] })
})

test('kit numbers: compact format and round ticks', () => {
  const K = kit()
  assert.equal(K.fmt(1284), '1,284')
  assert.equal(K.fmt(12900), '12.9K')
  assert.equal(K.fmt(4200000, { prefix: '$' }), '$4.2M')
  assert.equal(K.fmt(-3.456, { unit: '%' }), '−3.46%')
  assert.equal(K.fmt(120, { unit: 'ms' }), '120 ms')
  assert.deepEqual(K.ticks(0, 210), [0, 50, 100, 150, 200, 250])
  assert.deepEqual(K.ticks(-12, 30), [-20, -10, 0, 10, 20, 30])
  assert.deepEqual(K.ticks(5, 5), [0, 1, 2, 3, 4, 5])
})

test('kit answers: rank order, kanban board, saved values restored', () => {
  const K = kit()
  const items = K.items(['A', { id: 'b', title: 'Bee' }, { value: 3, label: 'Three' }])
  assert.deepEqual(items.map((x: Any) => [x.id, x.label]), [['A', 'A'], ['b', 'Bee'], ['3', 'Three']])
  assert.deepEqual(K.order(items, ['3', 'A']).map((x: Any) => x.id), ['3', 'A', 'b'], 'unknown items keep their place at the end')
  assert.deepEqual(K.order(items, null).map((x: Any) => x.id), ['A', 'b', '3'])
  assert.deepEqual(K.move(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a'])
  const board = K.board({ columns: [{ id: 'todo', title: 'To do', cards: ['x', 'y'] }, { title: 'Done', cards: [{ id: 'z', title: 'Zed' }] }] })
  assert.deepEqual(K.boardValue(board), { todo: ['x', 'y'], Done: ['z'] })
  const moved = K.boardRestore(board, { todo: ['y'], Done: ['x', 'z', 'gone'] })
  assert.deepEqual(K.boardValue(moved), { todo: ['y'], Done: ['x', 'z'] })
  const partial = K.boardRestore(board, { Done: ['x'] })
  assert.deepEqual(K.boardValue(partial), { todo: ['y'], Done: ['x', 'z'] }, 'cards the saved value does not name stay in their column')
})

test('kit table: columns, number detection, sort and filter', () => {
  const K = kit()
  const t = K.table({ rows: [{ id: 1, name: 'b', size: '1,200' }, { id: 2, name: 'a', size: 30 }, { id: 3, name: 'C', size: '' }] })
  assert.deepEqual(t.columns.map((c: Any) => [c.key, c.type]), [['name', 'text'], ['size', 'number']])
  assert.deepEqual(K.sortRows(t.rows, t.columns[1], 'desc').map((r: Any) => r.id), [1, 2, 3], 'empty values sort last')
  assert.deepEqual(K.sortRows(t.rows, t.columns[0], 'asc').map((r: Any) => r.name), ['a', 'b', 'C'])
  assert.deepEqual(K.filterRows(t.rows, 'C', t.columns).map((r: Any) => r.id), [3])
  const arr = K.table({ columns: ['Pkg', 'KB'], rows: [['ui', 120]] })
  assert.deepEqual(arr.rows, [{ Pkg: 'ui', KB: 120 }])
  assert.equal(K.rowId(arr.rows[0], 0, arr.columns), 'ui')
})

test('kit diff: line LCS with line numbers', () => {
  const K = kit()
  const d = K.diff('a\nb\nc', 'a\nB\nc\nd')
  assert.deepEqual(d.map((r: Any) => r.t + r.text), [' a', '-b', '+B', ' c', '+d'])
  assert.deepEqual([d[2].a, d[2].b, d[4].b], [null, 2, 4])
})

test('form capture / restore: a kit field is JSON', () => {
  const { capture, restore } = formHelpers()
  let restored = 0
  const f = { name: 'order', type: 'hidden', tagName: 'INPUT', value: '["b","a"]', json: true, dispatchEvent: () => (restored++, true) }
  const empty = { name: 'stars', type: 'hidden', tagName: 'INPUT', value: '', json: true }
  assert.deepEqual(capture([f, empty]), { order: ['b', 'a'], stars: null })
  restore([f], { order: { todo: ['x'] } })
  assert.equal(f.value, '{"todo":["x"]}')
  restore([f], { order: null })
  assert.equal(f.value, '')
  assert.ok(restored >= 0)
})

test('page assets: forms always, the kit only for pages that use it', () => {
  assert.equal(usesKit('<qf-bar-chart></qf-bar-chart>'), true)
  assert.equal(usesKit('<script>qf.ui.create("qf-donut")</script>'), true)
  assert.equal(usesKit("document.createElement('qf-rank')"), true)
  assert.equal(usesKit('<form><input name=a></form><meta name="qf-style" content="none">'), false)
  const plain = buildPageHtml('<form><input name=a required></form>', 'dark', DEFAULT_TOKENS.dark, 1600, undefined, ASSETS)
  assert.match(plain, /<style id="qf-forms">/)
  assert.doesNotMatch(plain, /<style id="qf-kit">/)
  assert.match(plain, /qfFormsStart/)
  const withKit = buildPageHtml('<qf-rank name=o></qf-rank>', 'light', DEFAULT_TOKENS.light, 1600, undefined, ASSETS)
  assert.match(withKit, /<style id="qf-kit">/)
  assert.ok(withKit.indexOf('id="qf-kit"') < withKit.indexOf('<qf-rank'), 'the kit comes before the page')
})

test('frame messages: submit-state and reveal', () => {
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'submit-state', can: true, top: 10, bottom: 46, label: 'Send' }), { type: 'submit-state', can: true, top: 10, bottom: 46, label: 'Send' })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'submit-state', can: false, top: null }), { type: 'submit-state', can: false, top: null, bottom: null, label: 'Submit' })
  assert.deepEqual(readMessage({ __qfRender: 1, type: 'reveal', top: 5, bottom: 9 }), { type: 'reveal', top: 5, bottom: 9 })
  assert.equal(readMessage({ __qfRender: 1, type: 'reveal', top: 'x' }), null)
})

const ID = '20261216-133719-qbv6-how-should-choices-look'

test('reads: `show answer` calls in shell commands', () => {
  assert.deepEqual(answerCalls(`cd "/c/p" && quadflow show answer ${ID} --wait 300; echo "exit $?"`), [{ id: ID, wait: true }])
  assert.deepEqual(answerCalls(`quadflow --json show answer ${ID}`), [{ id: ID, wait: false }])
  assert.deepEqual(answerCalls(`quadflow show answer ${ID} --wait=0`), [{ id: ID, wait: false }])
  assert.deepEqual(answerCalls(`quadflow show ask.html`), [])
  assert.deepEqual(answerCalls(`echo "quadflow show answer ${ID} --wait 5"`), [], 'quoted text is not a call')
})

test('reads: the answered revision in human and JSON output', () => {
  assert.equal(answeredRevision(`Answer to "How should choices look?" (${ID}), revision 6, 2026-12-16T18:40:28.051Z:\n{}`, ID), 6)
  assert.equal(answeredRevision(`The user skipped "X" (${ID}) without answering (revision 3, 2026-12-16T18:40:28.051Z).`, ID), 3)
  assert.equal(answeredRevision(`No answer to "X" (${ID}) yet.`, ID), null)
  assert.equal(answeredRevision(JSON.stringify({ ok: true, data: { id: ID, answered: true, status: 'submitted', revision: 9 } }), ID), 9)
  assert.equal(answeredRevision(JSON.stringify({ ok: true, data: { id: ID, answered: false, status: 'none', revision: null } }), ID), null)
})

const tool = (command: string, result: Any) => ({ kind: 'tool', name: 'Bash', input: { command }, result })

test('reads: a stopped wait whose command lived on is not an agent waiting (the missing "Tell the agent")', () => {
  // The real case: the user stopped `--wait`; on Windows the command outlived its shell, so the
  // marker stayed live and the chat thought the agent still waited.
  const stopped = agentReads([
    tool(`quadflow show answer ${ID} --wait 300`, { isError: true, text: "The user doesn't want to proceed with this tool use. The tool use was rejected." }),
  ]).get(ID)!
  assert.deepEqual([stopped.waiting, stopped.waitEnded, stopped.readRevision], [false, true, null])
  assert.equal(agentWaits(true, stopped), false, 'the live marker belongs to an orphaned command')
  assert.equal(afterAnswer({ status: 'submitted', revision: 6, answeredAt: '2026-12-16T18:40:28.051Z', waiting: agentWaits(true, stopped), reads: stopped, canTell: true, dismissed: false }), 'tell')

  const running = agentReads([tool(`quadflow show answer ${ID} --wait 300`, null)]).get(ID)!
  assert.equal(agentWaits(true, running), true)
  assert.equal(afterAnswer({ status: 'submitted', revision: 6, answeredAt: '', waiting: true, reads: running, canTell: true, dismissed: false }), 'sent')
  // Another agent (no call in this chat) waits: trust the marker.
  assert.equal(agentWaits(true, null), true)
  assert.equal(agentWaits(false, running), false)
})

test('reads: delivered, told, saved', () => {
  const read = agentReads([tool(`quadflow show answer ${ID}`, { isError: false, text: `Answer to "X" (${ID}), revision 6, 2026-12-16T18:40:28.051Z:\n{}` })]).get(ID)!
  const base = { status: 'submitted' as const, answeredAt: '2026-12-16T18:40:28.051Z', waiting: false, canTell: true, dismissed: false }
  assert.equal(afterAnswer({ ...base, revision: 6, reads: read }), 'delivered')
  assert.equal(afterAnswer({ ...base, revision: 8, reads: read }), 'tell', 'a newer revision is not read yet')
  const told = agentReads([{ kind: 'user', at: '2026-12-16T18:41:00.000Z', text: `I answered "X" (show ${ID})` }]).get(ID)!
  assert.equal(afterAnswer({ ...base, revision: 6, reads: told }), 'told')
  assert.equal(afterAnswer({ ...base, answeredAt: '2026-12-16T18:42:00.000Z', revision: 7, reads: told }), 'tell', 'a mention before this answer does not count')
  assert.equal(afterAnswer({ ...base, revision: 6, reads: NO_READS, canTell: false }), 'saved')
  assert.equal(afterAnswer({ ...base, revision: 6, reads: NO_READS, dismissed: true }), 'saved')
  assert.equal(afterAnswer({ ...base, status: 'declined', revision: 6, reads: NO_READS }), 'saved')
  // A background wait still runs until its task item finishes it.
  const bg = agentReads([tool(`quadflow show answer ${ID} --wait 60`, { isError: false, text: 'Command running in background', backgroundTaskId: 'b1' })]).get(ID)!
  assert.equal(bg.waiting, true)
  const done = agentReads([tool(`quadflow show answer ${ID} --wait 60`, { isError: false, text: '', backgroundTaskId: 'b1' }), { kind: 'task', taskId: 'b1', status: 'completed' }]).get(ID)!
  assert.deepEqual([done.waiting, done.waitEnded], [false, true])
})

function steps(): Any {
  let out: Any = null
  // eslint-disable-next-line no-new-func
  new Function('QF_STEPS_EXPORT', kitFile('steps.js'))((k: Any) => (out = k))
  return out
}

test('qf-question data: options from JSON, types, answers in words', () => {
  const K = kit()
  const opts = K.qOptions({ options: [{ value: 'a', title: 'Accent', icon: '🎨', preview: '<b>x</b>' }, { id: 'n', label: 'Neutral', desc: 'Quiet' }, 'Plain'] }, [])
  assert.deepEqual(opts.map((o: Any) => [o.value, o.title, o.desc, o.icon]), [['a', 'Accent', '', '🎨'], ['n', 'Neutral', 'Quiet', ''], ['Plain', 'Plain', undefined, undefined]])
  assert.equal(K.qType('', true), 'choice')
  assert.equal(K.qType('', false), 'text')
  assert.equal(K.qType('checkbox', true), 'multi')
  assert.equal(K.qType('scale', false), 'scale')
  assert.equal(K.qWords('choice', opts, 'n'), 'Neutral')
  assert.equal(K.qWords('multi', opts, ['a', 'n']), '• Accent\n• Neutral')
  assert.equal(K.qWords('multi', opts, ['a']), 'Accent')
  assert.equal(K.qWords('scale', [], 4, { min: 1, max: 5, labels: ['a', 'b', 'c', 'Good', 'e'] }), '4 of 5 · Good')
  assert.equal(K.qWords('text', [], ''), '')
})

test('steps: when a form steps, how one-line questions share a step, answers in words', () => {
  const S = steps()
  const mode = (attrs: Record<string, string | null>) => S.stepsMode({ hasAttribute: (k: string) => k in attrs, getAttribute: (k: string) => attrs[k] ?? null })
  assert.equal(mode({}), 'auto')
  assert.equal(mode({ 'data-qf-steps': 'off' }), 'off')
  assert.equal(mode({ 'data-qf-steps': '' }), 'on')
  assert.equal(mode({ 'data-qf-steps': 'on' }), 'on')
  // Each question its own step; runs of one-line questions share one (at most `max`).
  assert.deepEqual(S.pages([false, false, false], 4), [[0], [1], [2]])
  assert.deepEqual(S.pages([true, false, true, true, true, true, true, false], 4), [[0], [1], [2, 3, 4, 5], [6], [7]])
  assert.deepEqual(S.pages([true, true, true], 4), [[0, 1, 2]], 'a form of short fields stays one page (not stepped)')
  assert.equal(S.jsonWords({ a: [1, 2], b: true, c: null }), 'a: 1, 2; b: Yes')
  assert.equal(S.jsonWords(['x', { y: 'z' }]), 'x, y: z')
})

test('the page bridge with every injected file parses; steps and header are in it', () => {
  // eslint-disable-next-line no-new-func
  assert.doesNotThrow(() => new Function(bridgeScript('light', 1600, undefined, ASSETS.formsJs)))
  assert.match(ASSETS.formsJs, /function qfPageHeader\(/)
  assert.match(ASSETS.formsJs, /function qfSteps\(/)
  assert.match(ASSETS.formsCss, /\[data-qf-off\] \{ display: none !important \}/)
  assert.match(ASSETS.kitJs, /define\('qf-question'/)
})

test('the page bridge records the page’s own errors and blocked loads (qf.errors), not benign notices', () => {
  const b = bridgeScript('dark', 1600)
  assert.match(b, /addEventListener\('error',/)
  assert.match(b, /securitypolicyviolation/)
  assert.match(b, /get errors\(\)\{return errs\.slice\(\)\}/)
  assert.match(b, /ResizeObserver loop/, 'the browser’s ResizeObserver notice is not an error of the page')
  const check = kitFile('check.js')
  assert.match(check, /window\.qf\.errors/, 'the layout check reports them')
})
