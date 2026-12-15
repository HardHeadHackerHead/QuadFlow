// node --test --experimental-strip-types plugins/token-spend/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS,
  currentMonth,
  filterRows,
  formatTokens,
  formatUsd,
  groupBy,
  isMissingBinary,
  modelLabel,
  monthlyTotals,
  monthsOf,
  normalizeExtensions,
  normalizeSettings,
  parseReckonJson,
  projectLabel,
  reckonArgs,
  sumRows,
} from '../src/model.ts'

// Shape of `reckon --json --by source,model,project` (see reckon's render.rs snapshots).
const SAMPLE = JSON.stringify([
  { month: '2026-05', source: 'claude', model: 'anthropic/claude-opus-4.7', project: '/home/u/app', input: 100, output: 50, cache_read: 1000, cache_write: 10, reasoning: 0, cost_usd: 4 },
  { month: '2026-05', source: 'codex', model: 'openai/gpt-5.2', project: 'C:\\work\\api', input: 20, output: 10, cache_read: 0, cache_write: 0, reasoning: 30, cost_usd: 1 },
  { month: '2026-05', source: 'openrouter', model: 'google/gemini-2.5-pro', project: '', input: 5, output: 5, cache_read: 0, cache_write: 0, reasoning: 0, cost_usd: 0.5, known_cost_usd: 0.7 },
  { month: '2026-05', source: 'TOTAL', input: 125, output: 65, cache_read: 1000, cache_write: 10, reasoning: 30, cost_usd: 5.5 },
  { month: '2026-04', source: 'claude', model: 'anthropic/claude-opus-4.7', project: '/home/u/app', input: 10, output: 10, cache_read: 0, cache_write: 0, reasoning: 0, cost_usd: 2 },
  { month: '2026-04', source: 'TOTAL', input: 10, output: 10, cache_read: 0, cache_write: 0, reasoning: 0, cost_usd: 2 },
  { openrouter_balance: { fetched_at: '2026-05-11T12:00:00Z', total_credits: 100, total_usage: 25.5 } },
])

test('parse: data rows only, TOTAL dropped, balance kept', () => {
  const r = parseReckonJson(SAMPLE)
  assert.equal(r.rows.length, 4)
  assert.ok(r.rows.every((x) => x.source !== 'TOTAL'))
  assert.deepEqual(r.balance, { totalCredits: 100, totalUsage: 25.5, fetchedAt: '2026-05-11T12:00:00Z' })
  const or = r.rows.find((x) => x.source === 'openrouter')!
  assert.equal(or.knownCostUsd, 0.7)
  assert.equal(r.rows[0].cacheRead, 1000)
})

test('parse: tolerates leading noise, null cost, missing fields; rejects non-JSON', () => {
  const r = parseReckonJson('warning: something\n[{"month":"2026-01","source":"pi","cost_usd":null,"input":3}]')
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].costUsd, 0)
  assert.equal(r.rows[0].model, 'unknown')
  assert.equal(r.rows[0].project, '')
  assert.equal(r.balance, null)
  assert.deepEqual(parseReckonJson('[]').rows, [])
  assert.throws(() => parseReckonJson('error: boom'))
  assert.throws(() => parseReckonJson('{"a":1}'))
})

test('totals, months and filters', () => {
  const { rows } = parseReckonJson(SAMPLE)
  assert.deepEqual(monthsOf(rows), ['2026-05', '2026-04'])
  const may = filterRows(rows, { month: '2026-05' })
  const t = sumRows(may)
  assert.equal(t.costUsd, 5.5)
  assert.equal(t.tokens, 125 + 65 + 1000 + 10 + 30)
  assert.equal(filterRows(rows, { month: 'all', source: 'claude' }).length, 2)
  assert.equal(filterRows(rows, {}).length, 4)
  assert.deepEqual(
    monthlyTotals(rows).map((m) => [m.month, m.costUsd]),
    [
      ['2026-04', 2],
      ['2026-05', 5.5],
    ],
  )
})

test('groupBy: sorted by cost, shares, labels', () => {
  const { rows } = parseReckonJson(SAMPLE)
  const may = filterRows(rows, { month: '2026-05' })
  const bySource = groupBy(may, 'source')
  assert.deepEqual(
    bySource.map((g) => g.label),
    ['Claude Code', 'Codex', 'OpenRouter'],
  )
  assert.ok(Math.abs(bySource.reduce((s, g) => s + g.share, 0) - 1) < 1e-9)
  assert.deepEqual(
    groupBy(may, 'project').map((g) => g.label),
    ['app', 'api', '(no project)'],
  )
  assert.equal(groupBy(may, 'model')[0].label, 'claude-opus-4.7')
  // All-zero cost: shares fall back to tokens.
  const free = may.map((r) => ({ ...r, costUsd: 0 }))
  assert.ok(Math.abs(groupBy(free, 'source').reduce((s, g) => s + g.share, 0) - 1) < 1e-9)
  assert.deepEqual(groupBy([], 'source'), [])
})

test('labels and formatting', () => {
  assert.equal(projectLabel('C:\\Users\\me\\proj'), 'proj')
  assert.equal(projectLabel('/a/b/'), 'b')
  assert.equal(modelLabel('openai/gpt-5.2'), 'gpt-5.2')
  assert.equal(modelLabel('local-model'), 'local-model')
  assert.equal(formatUsd(0), '$0.00')
  assert.equal(formatUsd(0.004), '<$0.01')
  assert.equal(formatUsd(42.183), '$42.18')
  assert.equal(formatUsd(1234.5), '$1,235')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1500), '1.5K')
  assert.equal(formatTokens(12_716_356), '13M')
  assert.equal(formatTokens(2_500_000_000), '2.5B')
  assert.equal(currentMonth(new Date(2026, 0, 9)), '2026-01')
})

test('settings and argv', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS)
  const s = normalizeSettings({ refreshMinutes: -5, offline: true, timezone: 'America/New_York', miniMetric: 'both' })
  assert.equal(s.refreshMinutes, 0)
  assert.equal(s.miniMetric, 'both')
  assert.deepEqual(reckonArgs(s), ['--json', '--by', 'source,model,project', '--tz', 'America/New_York', '--offline'])
  // A time zone that is not a plain identifier never reaches the argv.
  assert.equal(normalizeSettings({ timezone: 'utc; rm -rf' }).timezone, 'local')
  assert.equal(normalizeSettings({ refreshMinutes: 99999 }).refreshMinutes, 1440)
})

test('output settings: extensions are cleaned and deduplicated', () => {
  assert.deepEqual(normalizeExtensions(['.Lock', 'svg', 'min.js', 'bad value', 'svg', 3, '--all-authors']), ['lock', 'svg', 'min.js'])
  assert.deepEqual(normalizeExtensions('lock'), [])
  assert.equal(normalizeSettings({ outputAllAuthors: true }).outputAllAuthors, true)
  assert.deepEqual(normalizeSettings({}).outputExcludeExtensions, [])
})

test('missing-binary detection', () => {
  assert.ok(isMissingBinary('program "reckon" was not found on PATH'))
  assert.ok(!isMissingBinary('error: invalid value for --tz'))
})
