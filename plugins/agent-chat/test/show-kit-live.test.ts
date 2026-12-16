import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
function kit(): Any {
  let out: Any = null
  // eslint-disable-next-line no-new-func
  new Function('QF_KIT_EXPORT', readFileSync(new URL('../src/show/kit/core.js', import.meta.url), 'utf8'))((k: Any) => (out = k))
  return out
}
const K = kit()

test('live data: which value a component gets (data-from, then id, then name)', () => {
  const data = { tests: { passed: 3 }, chart: { a: 1 }, order: ['x'] }
  assert.deepEqual(K.dataFor('tests.passed', 'chart', null, data), { found: true, value: 3 })
  assert.deepEqual(K.dataFor('tests.nope', 'chart', null, data), { found: false })
  assert.deepEqual(K.dataFor(null, 'chart', null, data), { found: true, value: { a: 1 } })
  assert.deepEqual(K.dataFor(null, '', 'order', data), { found: true, value: ['x'] })
  assert.deepEqual(K.dataFor(null, 'nope', 'nada', data), { found: false })
  assert.deepEqual(K.dataFor('', null, null, [1, 2]), { found: true, value: [1, 2] })
  assert.equal(K.at({ rows: [{ n: 'a' }] }, 'rows.0.n'), 'a')
})

test('live data: every component type has a plan', () => {
  // Data components: the value is their data (what the JSON child holds).
  for (const tag of ['qf-bar-chart', 'qf-line-chart', 'qf-donut', 'qf-table', 'qf-timeline', 'qf-diff', 'qf-options', 'qf-rank', 'qf-kanban', 'qf-question']) {
    assert.deepEqual(K.plan(tag, { a: 1 }), { hasData: true, data: { a: 1 } }, tag)
  }
  // Attribute components.
  assert.deepEqual(K.plan('qf-stat', { value: '1,204', delta: '+4%', trend: [1, 2, 3], junk: 1 }), { hasData: false, attrs: { value: '1,204', delta: '+4%', trend: [1, 2, 3] } })
  assert.deepEqual(K.plan('qf-stat', 42), { hasData: false, attrs: { value: 42 } })
  assert.deepEqual(K.plan('qf-sparkline', [1, 3, 2]), { hasData: false, attrs: { values: [1, 3, 2] } })
  assert.deepEqual(K.plan('qf-slider', { max: 10, min: 0 }), { hasData: false, attrs: { max: 10, min: 0 } })
  assert.deepEqual(K.plan('qf-rating', { max: 10 }), { hasData: false, attrs: { max: 10 } })
  assert.deepEqual(K.plan('qf-tags', { suggestions: 'a,b' }), { hasData: false, attrs: { suggestions: 'a,b' } })
  assert.deepEqual(K.plan('qf-callout', 'Build passed'), { hasData: false, text: 'Build passed' })
  assert.deepEqual(K.plan('qf-callout', { type: 'success', heading: 'Done', text: 'All green' }), { hasData: false, attrs: { type: 'success', heading: 'Done' }, text: 'All green' })
  assert.deepEqual(K.plan('qf-code', { code: 'x = 1', lang: 'py' }), { hasData: false, attrs: { lang: 'py' }, text: 'x = 1' })
  assert.deepEqual(K.plan('qf-compare', { 'after-label': 'Now' }), { hasData: false, attrs: { 'after-label': 'Now' } })
  assert.deepEqual(K.plan('qf-tabs', 'Results'), { hasData: false, tab: 'Results' })
  assert.deepEqual(K.plan('qf-tabs', { active: 2 }), { hasData: false, tab: 2 })
  // Explicit form for any component.
  assert.deepEqual(K.plan('qf-bar-chart', { $data: { a: 2 }, $attrs: { title: 'T' } }), { hasData: true, data: { a: 2 }, attrs: { title: 'T' } })
  assert.equal(K.attrText([1, 2]), '[1,2]')
  assert.equal(K.attrText(false), null)
  assert.equal(K.attrText(true), '')
})

test('live data: input components keep the user\'s value for items that still exist', () => {
  // Options: a choice that is gone is dropped.
  const opts = { options: [{ id: 'a' }, { id: 'b' }] }
  assert.deepEqual(K.pruneValue('qf-options', 'a', opts), { value: 'a', changed: false })
  assert.deepEqual(K.pruneValue('qf-options', 'z', opts), { value: null, changed: true })
  assert.deepEqual(K.pruneValue('qf-options', ['a', 'z'], opts), { value: ['a'], changed: true })
  // Rank: the user's order stays, removed items go, new ones are appended by K.order.
  const items = ['C', 'A', 'D']
  const pr = K.pruneValue('qf-rank', ['A', 'B', 'C'], items)
  assert.deepEqual(pr, { value: ['A', 'C'], changed: true })
  assert.deepEqual(K.order(K.items(items), pr.value).map((x: Any) => x.id), ['A', 'C', 'D'])
  // Kanban: moved cards stay where the user put them, a new card lands in its own column.
  const board = { columns: [{ id: 'todo', cards: [{ id: '1' }, { id: '2' }, { id: '4' }] }, { id: 'done', cards: [] }] }
  const v = { todo: ['2'], done: ['1', '3'], gone: ['x'] }
  const kp = K.pruneValue('qf-kanban', v, board)
  assert.deepEqual(kp, { value: { todo: ['2'], done: ['1'] }, changed: true })
  assert.deepEqual(K.boardValue(K.boardRestore(K.board(board), kp.value)), { todo: ['2', '4'], done: ['1'] })
  // Table selection, question choices.
  const table = { rows: [{ id: 'r1' }, { id: 'r2' }] }
  assert.deepEqual(K.pruneValue('qf-table', ['r2', 'r9'], table), { value: ['r2'], changed: true })
  assert.deepEqual(K.pruneValue('qf-question', 'b', { options: ['a', 'b'] }), { value: 'b', changed: false })
  assert.deepEqual(K.pruneValue('qf-question', 'c', { options: ['a', 'b'] }), { value: null, changed: true })
  assert.deepEqual(K.pruneValue('qf-question', 4, { options: [] }), { value: 4, changed: false }, 'a scale value stays')
  // Value inputs without items keep theirs.
  for (const tag of ['qf-slider', 'qf-rating', 'qf-tags']) assert.deepEqual(K.pruneValue(tag, 7, {}), { value: 7, changed: false })
  assert.deepEqual(K.pruneValue('qf-options', null, opts), { value: null, changed: false })
})

test('live data: a pushed object merges into the component data', () => {
  const old = { columns: [{ key: 'test' }], rows: [] }
  assert.deepEqual(K.mergeData(old, { rows: [{ test: 'a' }] }), { columns: [{ key: 'test' }], rows: [{ test: 'a' }] })
  assert.deepEqual(K.mergeData(old, { rows: [] }, true), { rows: [] }, '$data replaces')
  assert.deepEqual(K.mergeData({ a: 1 }, [1, 2]), [1, 2])
  assert.deepEqual(K.mergeData([1], { a: 1 }), { a: 1 })
})

test('live data: stat numbers count from the old value', () => {
  assert.deepEqual(K.numParts('$1,284 ms'), { pre: '$', n: 1284, post: ' ms', dec: 0, sep: true })
  assert.deepEqual(K.numParts('12.5%'), { pre: '', n: 12.5, post: '%', dec: 1, sep: false })
  assert.equal(K.numParts('–'), null)
})
