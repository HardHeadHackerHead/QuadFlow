// node --test --experimental-strip-types plugins/token-spend/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  UNMATCHED,
  gitReckonArgs,
  matchRepo,
  outputTotals,
  parseGitReckonJson,
  pathKey,
  plainPath,
  projectOutput,
  repoLabel,
  skippedRepos,
} from '../src/output.ts'
import type { SpendRow } from '../src/model.ts'

// Shape of `git-reckon --format json` on Windows (verbatim paths, one bad repo).
const DEC = JSON.stringify({
  schema_version: 1,
  range: { start: '2026-12-01', end: '2027-01-01' },
  results: [
    { repo: '\\\\?\\E:\\hq', author: 'a@b', commits: 631, files: 900, insertions: 1000000, deletions: 22433, changed_lines: 1022433 },
    { repo: '\\\\?\\C:\\Users\\me\\Desktop\\Quads Lab\\QuadCode', author: 'a@b', commits: 53, files: 798, insertions: 59711, deletions: 4562, changed_lines: 64273 },
    { repo: 'E:\\ferivox-cloud', author: 'a@b', commits: 0, files: 0, insertions: 0, deletions: 0, changed_lines: 0 },
  ],
  totals: { commits: 684 },
  errors: [
    { repo: 'C:\\Users\\me', message: 'Git command failed in C:\\Users\\me: git rev-parse --verify --quiet HEAD returned exit 128: fatal: not a git repository (or any of the parent directories): .git' },
    { repo: 'E:\\gone', message: 'Git command failed in E:\\gone: could not execute git: The directory name is invalid. (os error 267)' },
  ],
  advice: [],
})

const spend = (project: string, costUsd: number, month = '2026-12'): SpendRow => ({
  month,
  source: 'claude',
  model: 'anthropic/claude-opus-5-5',
  project,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  costUsd,
  knownCostUsd: null,
})

test('parse: plain paths, results, skip reasons', () => {
  const m = parseGitReckonJson(DEC, '2026-12')
  assert.equal(m.month, '2026-12')
  assert.equal(m.repos.length, 3)
  assert.equal(m.repos[0].repo, 'E:\\hq')
  assert.equal(m.repos[1].changedLines, 64273)
  assert.deepEqual(
    m.skipped.map((s) => s.reason),
    ['not a git repository', 'folder not found'],
  )
  assert.throws(() => parseGitReckonJson('error: boom', '2026-12'))
  assert.throws(() => parseGitReckonJson('{"a":1}', '2026-12'))
})

test('paths: verbatim prefix, labels, lossy keys', () => {
  assert.equal(plainPath('\\\\?\\C:\\x\\y'), 'C:\\x\\y')
  assert.equal(plainPath('\\\\?\\UNC\\server\\share'), '\\\\server\\share')
  assert.equal(plainPath('/home/u/x'), '/home/u/x')
  assert.equal(repoLabel('\\\\?\\E:\\hq'), 'hq')
  // reckon's decoded Claude Code project name and the real path meet.
  assert.equal(pathKey('C//Users/me/Desktop/Quads/Lab/QuadCode'), pathKey('C:\\Users\\me\\Desktop\\Quads Lab\\QuadCode'))
  assert.equal(pathKey('E//hq'), 'e/hq')
})

test('matchRepo: exact, worktree inside a repo, longest wins, none', () => {
  const keys = ['e/hq', 'e/ferivox', 'e/ferivox/cloud', 'c/users/me/desktop/quads/lab/quadcode']
  assert.equal(matchRepo('e/hq', keys), 'e/hq')
  assert.equal(matchRepo('c/users/me/desktop/quads/lab/quadcode/claude/worktrees/agent/a1', keys), 'c/users/me/desktop/quads/lab/quadcode')
  assert.equal(matchRepo('e/ferivox/cloud', keys), 'e/ferivox/cloud')
  assert.equal(matchRepo('e/ferivox/src', keys), 'e/ferivox')
  assert.equal(matchRepo('e/hqx', keys), null) // a prefix of the text is not a parent folder
  assert.equal(matchRepo('d/elsewhere', keys), null)
})

test('projectOutput: joins cost to repos, unmatched bucket, cost per 1k lines', () => {
  const m = parseGitReckonJson(DEC, '2026-12')
  const rows = projectOutput([m], [
    spend('E//hq', 500),
    spend('E//hq/sub/dir', 100),
    spend('C//Users/me/Desktop/Quads/Lab/QuadCode/.claude/worktrees/x', 64.273),
    spend('D//scratch', 7),
    spend('', 3),
  ])
  const hq = rows.find((r) => r.label === 'hq')!
  assert.equal(hq.costUsd, 600)
  assert.equal(hq.commits, 631)
  assert.ok(Math.abs((hq.costPerKLines ?? 0) - (600 / 1022433) * 1000) < 1e-12)
  const qc = rows.find((r) => r.label === 'QuadCode')!
  assert.ok(Math.abs((qc.costPerKLines ?? 0) - 1) < 1e-9) // $64.273 over 64,273 lines = $1 / 1k
  const none = rows.find((r) => r.key === UNMATCHED)!
  assert.equal(none.costUsd, 10)
  assert.equal(none.costPerKLines, null)
  // A repo with no commits and no spend is left out.
  assert.ok(!rows.some((r) => r.label === 'ferivox-cloud'))
  assert.equal(rows[0].label, 'hq') // most expensive first

  const t = outputTotals(rows)
  assert.equal(t.commits, 684)
  assert.equal(t.changedLines, 1022433 + 64273)
  assert.equal(t.unmatchedCostUsd, 10)
  assert.ok(Math.abs(t.matchedCostUsd - 664.273) < 1e-9)
  // Only matched spend counts against lines.
  assert.ok(Math.abs((t.costPerKLines ?? 0) - (664.273 / (1022433 + 64273)) * 1000) < 1e-12)
})

test('projectOutput sums several months', () => {
  const a = parseGitReckonJson(DEC, '2026-12')
  const b = { ...a, month: '2026-11' }
  const rows = projectOutput([a, b], [spend('E//hq', 1, '2026-11'), spend('E//hq', 1)])
  const hq = rows.find((r) => r.label === 'hq')!
  assert.equal(hq.commits, 1262)
  assert.equal(hq.costUsd, 2)
})

test('skippedRepos: distinct and sorted', () => {
  const m = parseGitReckonJson(DEC, '2026-12')
  assert.deepEqual(
    skippedRepos([m, m]).map((s) => s.repo),
    ['C:\\Users\\me', 'E:\\gone'],
  )
})

test('gitReckonArgs', () => {
  assert.deepEqual(gitReckonArgs('2026-12', ['E:\\hq'], { allAuthors: false, excludeExtensions: [] }), [
    '--no-config',
    '--month',
    '2026-12',
    '--format',
    'json',
    '--show-all',
    'E:\\hq',
  ])
  assert.deepEqual(gitReckonArgs('2026-12', [], { allAuthors: true, excludeExtensions: ['lock', 'svg'] }).slice(6), [
    '--all-authors',
    '--exclude-extension',
    'lock',
    '--exclude-extension',
    'svg',
  ])
})

test('projectHistory lines up every month per project; pace projection', async () => {
  const { projectHistory, monthElapsed, projectToMonthEnd } = await import('../src/output.ts')
  const months = [
    { month: '2026-12', repos: [{ repo: 'E:/hq', commits: 2, files: 1, insertions: 10, deletions: 2, changedLines: 12 }], skipped: [] },
    { month: '2026-11', repos: [{ repo: 'E:/hq', commits: 1, files: 1, insertions: 5, deletions: 0, changedLines: 5 }, { repo: 'E:/x', commits: 1, files: 1, insertions: 1, deletions: 0, changedLines: 1 }], skipped: [] },
  ]
  const h = projectHistory(months, [spend('E//hq', 4, '2026-12'), spend('E//hq', 1, '2026-11')])
  assert.deepEqual(h.get('e/hq')?.map((p) => [p.month, p.changedLines, p.costUsd]), [['2026-11', 5, 1], ['2026-12', 12, 4]])
  assert.deepEqual(h.get('e/x')?.map((p) => p.changedLines), [1, 0])
  assert.equal(monthElapsed('2026-11', new Date(2026, 11, 16)), null)
  const half = monthElapsed('2026-12', new Date(2026, 11, 16, 12))
  assert.ok(half !== null && half > 0.45 && half < 0.55)
  assert.equal(projectToMonthEnd(100, 0.5), 200)
  assert.equal(projectToMonthEnd(100, 0.05), null)
})
