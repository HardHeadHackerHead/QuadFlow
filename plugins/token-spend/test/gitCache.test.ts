import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_MONTHS,
  addMonths,
  cacheKey,
  cachedMonths,
  coverMonths,
  emptyCache,
  filtersSig,
  loadCache,
  mergeMonth,
  planFetch,
  pruneCache,
} from '../src/gitCache.ts'
import type { GitMonth } from '../src/output.ts'

const SIG = filtersSig({ allAuthors: false, excludeExtensions: [] })
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime()
const month = (m: string, repos: [string, number][], skipped: [string, string][] = []): GitMonth => ({
  month: m,
  repos: repos.map(([repo, lines]) => ({ repo, commits: lines ? 1 : 0, files: 1, insertions: lines, deletions: 0, changedLines: lines })),
  skipped: skipped.map(([repo, reason]) => ({ repo, reason })),
})

test('coverMonths: back to the oldest spend month, no gaps, at least 6, at most 36', () => {
  assert.deepEqual(coverMonths('2026-12', ['2026-11', '2026-09']), ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07'])
  assert.equal(coverMonths('2026-12', ['2025-01']).length, 24)
  assert.equal(coverMonths('2026-12', ['2001-01']).length, MAX_MONTHS)
  assert.equal(coverMonths('2026-12', []).length, 6)
  assert.equal(addMonths('2026-01', -1), '2025-12')
})

test('closed months are read once; the current month every time', () => {
  let c = emptyCache(SIG)
  const repos = ['E:\\hq', 'C:\\code\\app']
  assert.deepEqual(planFetch(c, ['2026-12', '2026-11'], repos).map((j) => j.month), ['2026-12', '2026-11'])
  const now = at(2026, 12, 15)
  c = mergeMonth(c, '2026-12', repos, month('2026-12', [['\\\\?\\E:\\hq', 10]]), now)
  c = mergeMonth(c, '2026-11', repos, month('2026-11', [['E:\\hq', 5], ['C:\\code\\app', 3]]), now)
  assert.equal(c.months['2026-12'].final, false)
  assert.equal(c.months['2026-11'].final, true)
  // Asked but not answered = zero, so not asked again.
  assert.equal(c.months['2026-12'].repos['c/code/app'].changedLines, 0)
  assert.deepEqual(planFetch(c, ['2026-12', '2026-11'], repos), [{ month: '2026-12', repos }])
})

test('a month read on its last day is read again; a new project only for what it lacks', () => {
  let c = emptyCache(SIG)
  c = mergeMonth(c, '2026-11', ['E:\\hq'], month('2026-11', [['E:\\hq', 5]]), at(2026, 11, 30))
  assert.equal(c.months['2026-11'].final, false)
  c = mergeMonth(c, '2026-11', ['E:\\hq'], month('2026-11', [['E:\\hq', 7]]), at(2026, 12, 3))
  assert.equal(c.months['2026-11'].final, true)
  assert.equal(c.months['2026-11'].repos['e/hq'].changedLines, 7)
  assert.deepEqual(planFetch(c, ['2026-11'], ['E:\\hq', 'E:\\new']), [{ month: '2026-11', repos: ['E:\\new'] }])
  c = mergeMonth(c, '2026-11', ['E:\\new'], month('2026-11', [['E:\\new', 2]]), at(2026, 12, 15))
  assert.equal(c.months['2026-11'].final, true)
  assert.equal(c.months['2026-11'].repos['e/hq'].changedLines, 7, 'other repositories are kept')
})

test('cachedMonths shows only current projects; skipped ones are listed', () => {
  let c = emptyCache(SIG)
  c = mergeMonth(c, '2026-11', ['E:\\hq', 'E:\\gone', 'C:\\Users\\me'], month('2026-11', [['E:\\hq', 5], ['E:\\gone', 9]], [['C:\\Users\\me', 'not a git repository']]), at(2026, 12, 15))
  const [m] = cachedMonths(c, ['e:\\HQ', 'C:\\Users\\me'])
  assert.deepEqual(m.repos.map((r) => r.changedLines), [5])
  assert.deepEqual(m.skipped, [{ repo: 'C:\\Users\\me', reason: 'not a git repository' }])
})

test('loadCache rejects another filter set; keys differ per filter set; prune keeps the newest', () => {
  const other = filtersSig({ allAuthors: true, excludeExtensions: ['lock'] })
  assert.notEqual(cacheKey(SIG), cacheKey(other))
  const c = mergeMonth(emptyCache(SIG), '2026-11', ['E:\\hq'], month('2026-11', [['E:\\hq', 5]]))
  assert.deepEqual(loadCache(c, other).months, {})
  assert.equal(loadCache(JSON.parse(JSON.stringify(c)), SIG).months['2026-11'].repos['e/hq'].changedLines, 5)
  assert.deepEqual(loadCache(null, SIG), emptyCache(SIG))
  let big = emptyCache(SIG)
  for (let i = 0; i < MAX_MONTHS + 4; i++) big = mergeMonth(big, addMonths('2026-12', -i), [], month('x', []))
  const pruned = pruneCache(big)
  assert.equal(Object.keys(pruned.months).length, MAX_MONTHS)
  assert.ok(pruned.months['2026-12'] && !pruned.months[addMonths('2026-12', -(MAX_MONTHS + 3))])
})
