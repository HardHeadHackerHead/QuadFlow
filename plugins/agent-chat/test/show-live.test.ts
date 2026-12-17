import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dataAt,
  idTime,
  liveAgo,
  newMeta,
  nextData,
  nextMeta,
  parseDataArgs,
  parseDataFile,
  parseMeta,
  parseUpdateArgs,
  prunableVersions,
  versionRelPath,
} from '../src/show/live.ts'
import { isPinned, parsePins, pinnedFirst, pinsText, setPinned } from '../src/show/pins.ts'
import { answerReport, formatAnswerReport, nextAnswer, parseAnswerFile } from '../src/show/answer.ts'
import { isShowCommand } from '../src/show/detect.ts'

const T0 = new Date('2026-12-16T10:00:00Z')
const T1 = new Date('2026-12-16T10:05:00Z')

test('parseUpdateArgs', () => {
  assert.deepEqual(parseUpdateArgs(['20261216-100000-abcd', 'p.html']), { ok: true, args: { id: '20261216-100000-abcd', file: 'p.html', title: null } })
  assert.deepEqual(parseUpdateArgs(['x', 'p.html', '--title', ' New  title ']), { ok: true, args: { id: 'x', file: 'p.html', title: 'New title' } })
  assert.deepEqual(parseUpdateArgs(['--help']), { ok: false, help: true })
  assert.match((parseUpdateArgs([]) as { error: string }).error, /missing <id>/)
  assert.match((parseUpdateArgs(['x']) as { error: string }).error, /missing <file.html>/)
  assert.match((parseUpdateArgs(['x', 'a', 'b']) as { error: string }).error, /one <id>/)
  assert.match((parseUpdateArgs(['x', 'a', '--nope']) as { error: string }).error, /unknown option/)
})

test('parseDataArgs: a file, inline JSON, --replace, no stdin', () => {
  assert.deepEqual(parseDataArgs(['x', 'd.json']), { ok: true, args: { id: 'x', file: 'd.json', json: null, replace: false, append: [] } })
  assert.deepEqual(parseDataArgs(['x', '{"a":1}', '--replace']), { ok: true, args: { id: 'x', file: null, json: '{"a":1}', replace: true, append: [] } })
  assert.deepEqual(parseDataArgs(['x', '[1,2]']), { ok: true, args: { id: 'x', file: null, json: '[1,2]', replace: false, append: [] } })
  assert.deepEqual(parseDataArgs(['x', '42']), { ok: true, args: { id: 'x', file: null, json: '42', replace: false, append: [] } })
  assert.match((parseDataArgs(['x', '-']) as { error: string }).error, /stdin/)
  assert.match((parseDataArgs(['x']) as { error: string }).error, /missing the data/)
  assert.match((parseDataArgs(['x', '{"a":1}', 'more']) as { error: string }).error, /quote inline JSON/)
  assert.deepEqual(parseDataArgs(['-h']), { ok: false, help: true })
})

test('meta: new, next, parse; pages from before live pages are revision 1', () => {
  const m = newMeta('id1', 'Title', T0)
  assert.deepEqual(m, { id: 'id1', title: 'Title', createdAt: T0.toISOString(), updatedAt: T0.toISOString(), revision: 1 })
  const n = nextMeta(m, 'id1', 'Title 2', T1)
  assert.deepEqual([n.revision, n.createdAt, n.updatedAt, n.title], [2, T0.toISOString(), T1.toISOString(), 'Title 2'])
  assert.equal(nextMeta(null, 'id1', 'T', T1).revision, 2)
  assert.deepEqual(parseMeta(JSON.stringify(n)), n)
  assert.equal(parseMeta('{"id":"x","revision":0}'), null)
  assert.equal(parseMeta('nope'), null)
  assert.equal(versionRelPath('id1', 3), 'renders/id1.v3.html')
  assert.deepEqual(prunableVersions(6, 5), [])
  assert.deepEqual(prunableVersions(8, 5), [2, 1])
})

test('nextData: merges objects (null removes), --replace replaces, size cap', () => {
  const a = nextData(null, { passed: 1, total: 10 }, {}, T0)
  assert.ok(a.ok)
  if (!a.ok) return
  assert.deepEqual(a.file, { revision: 1, updatedAt: T0.toISOString(), data: { passed: 1, total: 10 } })
  const b = nextData(a.file, { passed: 4, total: null, failed: 1 }, {}, T1)
  assert.ok(b.ok && b.file.revision === 2)
  if (b.ok) assert.deepEqual(b.file.data, { passed: 4, failed: 1 })
  const c = nextData(a.file, { x: 1 }, { replace: true })
  if (c.ok) assert.deepEqual(c.file.data, { x: 1 })
  const d = nextData(a.file, [1, 2])
  if (d.ok) assert.deepEqual(d.file.data, [1, 2])
  const big = nextData(null, { s: 'x'.repeat(1024 * 1024 + 10) })
  assert.equal(big.ok, false)
  assert.deepEqual(parseDataFile(a.ok ? a.text : ''), a.ok ? a.file : null)
  assert.equal(parseDataFile('{"data":1}'), null)
})

test('dataAt: dotted paths', () => {
  const v = { tests: { passed: 3, rows: [{ name: 'a' }] } }
  assert.equal(dataAt(v, 'tests.passed'), 3)
  assert.equal(dataAt(v, 'tests.rows.0.name'), 'a')
  assert.equal(dataAt(v, 'nope.x'), undefined)
  assert.equal(dataAt(v, ''), v)
})

test('liveAgo and idTime', () => {
  const now = Date.parse('2026-12-16T10:00:00Z')
  assert.equal(liveAgo('2026-12-16T09:59:58Z', now), 'just now')
  assert.equal(liveAgo('2026-12-16T09:59:57Z', now), 'just now')
  assert.equal(liveAgo('2026-12-16T09:59:30Z', now), '30s ago')
  assert.equal(liveAgo('2026-12-16T09:57:00Z', now), '3 min ago')
  assert.equal(liveAgo('2026-12-16T07:00:00Z', now), '3 h ago')
  assert.equal(liveAgo('', now), '')
  const d = idTime('20261215-143012-k3f9-x')
  assert.deepEqual([d?.getFullYear(), d?.getMonth(), d?.getDate(), d?.getHours(), d?.getMinutes()], [2026, 11, 15, 14, 30])
  assert.equal(idTime('nope'), null)
})

test('pins: set, unset, order, parse', () => {
  let p = setPinned([], 'a', true, 'A', T0)
  p = setPinned(p, 'b', true, 'B', T1)
  assert.deepEqual(p.map((x) => x.id), ['b', 'a'])
  assert.ok(isPinned(p, 'a'))
  assert.deepEqual(parsePins(pinsText(p)), p)
  p = setPinned(p, 'a', false)
  assert.deepEqual(p.map((x) => x.id), ['b'])
  assert.deepEqual(parsePins('{"pins":[{"id":"x"},{"id":"x"},{"nope":1}]}'), [{ id: 'x', title: 'x', at: '' }])
  assert.deepEqual(parsePins('garbage'), [])
  const items = [{ id: '1' }, { id: '2' }, { id: '3' }]
  assert.deepEqual(pinnedFirst(items, [{ id: '3', title: '', at: '' }, { id: '2', title: '', at: '' }]).map((x) => x.id), ['3', '2', '1'])
})

test('answers keep the page revision they were given on', () => {
  const r = nextAnswer(null, 'submitted', { a: 1 }, T0, 2)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.file.pageRevision, 2)
  assert.equal(parseAnswerFile(r.text)?.pageRevision, 2)
  const plain = nextAnswer(null, 'submitted', { a: 1 }, T0)
  assert.ok(plain.ok && plain.file.pageRevision === undefined)
  const rep = answerReport('id', 'T', r.file, { pageRevision: 4 })
  assert.deepEqual([rep.pageRevision, rep.pageNow], [2, 4])
  assert.match(formatAnswerReport(rep), /revision 2 of the page; it was updated since and is now at revision 4/)
  assert.equal(answerReport('id', 'T', r.file, { pageRevision: 2 }).pageNow, undefined)
})

test('update / data / pin calls are not shown as pages', () => {
  for (const c of ['quadflow show update 20261216-100000-abcd p.html', 'quadflow show data x d.json', 'quadflow show pin x', 'quadflow show unpin x']) assert.equal(isShowCommand(c), false, c)
  assert.equal(isShowCommand('quadflow show p.html --pin'), true)
})
