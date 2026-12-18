import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dashboardUrl,
  deploymentTitle,
  errorRate,
  fixPrompt,
  formatMetric,
  matchProject,
  maskValue,
  mergeLogs,
  parseDotenv,
  relativeTime,
  rollupStatus,
  sparkPath,
  statusLabel,
  statusTone,
} from '../src/model.ts'
import type { ProjectSummary } from '../src/types.ts'

const p = (name: string): ProjectSummary => ({ id: name, name, description: null, updatedAt: '', workspaceId: null })

test('status tones and labels', () => {
  assert.equal(statusTone('CRASHED'), 'error')
  assert.equal(statusTone('BUILDING'), 'primary')
  assert.equal(statusTone('SUCCESS'), 'success')
  assert.equal(statusTone(null), 'neutral')
  assert.equal(statusLabel('SUCCESS'), 'Online')
  assert.equal(statusLabel('DEPLOYING'), 'Deploying')
  assert.equal(statusLabel(undefined), 'No deploys')
})

test('rollup picks the most telling status', () => {
  assert.equal(rollupStatus(['SUCCESS', 'CRASHED', 'BUILDING']), 'CRASHED')
  assert.equal(rollupStatus(['SUCCESS', 'BUILDING']), 'BUILDING')
  assert.equal(rollupStatus(['SUCCESS', 'SLEEPING']), 'SLEEPING')
  assert.equal(rollupStatus(['REMOVED', null]), null)
})

test('relative time', () => {
  const now = Date.parse('2026-01-02T00:00:00Z')
  assert.equal(relativeTime('2026-01-01T23:59:50Z', now), 'just now')
  assert.equal(relativeTime('2026-01-01T23:50:00Z', now), '10m ago')
  assert.equal(relativeTime('2026-01-01T21:00:00Z', now), '3h ago')
  assert.equal(relativeTime(null, now), '')
})

test('project matching by folder name', () => {
  const list = [p('quadslab-website'), p('hey-quad'), p('zero'), p('getabe.app')]
  assert.equal(matchProject('quadslab-website', list)?.name, 'quadslab-website')
  assert.equal(matchProject('HeyQuad', list)?.name, 'hey-quad')
  assert.equal(matchProject('getabe', list)?.name, 'getabe.app')
  assert.equal(matchProject('QuadCode', list), null)
  // Short names only match exactly.
  assert.equal(matchProject('zero-two', list), null)
})

test('log merging dedupes, orders and caps', () => {
  const a = [{ timestamp: '1', message: 'a', severity: null }, { timestamp: '2', message: 'b', severity: null }]
  const merged = mergeLogs(a, [{ timestamp: '2', message: 'b', severity: null }, { timestamp: '3', message: 'c', severity: null }])
  assert.deepEqual(merged.map((l) => l.message), ['a', 'b', 'c'])
  assert.equal(mergeLogs(a, []), a)
  const out = mergeLogs(a, [{ timestamp: '0', message: 'z', severity: null }])
  assert.deepEqual(out.map((l) => l.message), ['z', 'a', 'b'])
  assert.equal(mergeLogs(a, [{ timestamp: '9', message: 'x', severity: null }], 2).length, 2)
})

test('dotenv parsing', () => {
  const env = parseDotenv('# c\nexport A=1\nB = "two words"\nC=\'x\'\nD=plain # comment\nE="multi\nline"\nbad line\n')
  assert.deepEqual(env, { A: '1', B: 'two words', C: 'x', D: 'plain', E: 'multi\nline' })
})

test('masking keeps references visible', () => {
  assert.equal(maskValue('${{ Postgres.DATABASE_URL }}'), '${{ Postgres.DATABASE_URL }}')
  assert.equal(maskValue('secret'), '••••••')
  assert.equal(maskValue(''), '')
})

test('deployment titles and urls', () => {
  assert.equal(deploymentTitle({ id: '1', status: 'SUCCESS', createdAt: '', meta: { commitMessage: 'Fix it\n\nbody' } }), 'Fix it')
  assert.equal(deploymentTitle({ id: '1', status: 'SUCCESS', createdAt: '', meta: { reason: 'redeploy' } }), 'Redeploy')
  assert.equal(dashboardUrl('p', 's', 'e'), 'https://railway.com/project/p/service/s?environmentId=e')
  assert.equal(dashboardUrl('p'), 'https://railway.com/project/p')
})

test('metrics formatting and sparkline', () => {
  assert.equal(formatMetric('CPU_USAGE', 0.5), '0.50 vCPU')
  assert.equal(formatMetric('MEMORY_USAGE_GB', 0.25), '256 MB')
  assert.equal(formatMetric('MEMORY_USAGE_GB', undefined), '—')
  assert.equal(sparkPath([1], 10, 10), '')
  assert.match(sparkPath([0, 1, 2], 100, 20), /^M0\.0,19\.0 L50\.0,10\.0 L100\.0,1\.0$/)
  assert.deepEqual(errorRate([200, 404, 500, 200]), { total: 4, errors: 2, pct: 50 })
})

test('fix prompt carries the log tails', () => {
  const prompt = fixPrompt({
    projectName: 'P',
    serviceName: 'api',
    environmentName: 'production',
    deployment: { id: 'd1', status: 'FAILED', createdAt: '', meta: { commitHash: 'abcdef123', commitMessage: 'oops' } },
    buildLogs: [{ timestamp: '1', message: 'npm ERR! missing script', severity: 'error' }],
    deployLogs: [],
  })
  assert.match(prompt, /service "api"/)
  assert.match(prompt, /abcdef1/)
  assert.match(prompt, /npm ERR! missing script/)
  assert.doesNotMatch(prompt, /Deploy logs/)
})

import { arrangeProjects, filterCounts, normalizePrefs, sortProjects, type ProjectRowInfo } from '../src/model.ts'

const rows: ProjectRowInfo[] = [
  { id: 'a', name: 'alpha', status: 'SUCCESS', lastDeployAt: '2026-01-03' },
  { id: 'b', name: 'Bravo', status: 'CRASHED', lastDeployAt: '2026-01-01' },
  { id: 'c', name: 'charlie', status: 'SLEEPING', lastDeployAt: '2026-01-05' },
  { id: 'd', name: 'delta', status: 'BUILDING', lastDeployAt: null },
]

test('prefs normalize bad input', () => {
  assert.deepEqual(normalizePrefs(null), { order: [], hidden: [], sort: 'custom', dismissed: [] })
  assert.deepEqual(normalizePrefs({ order: ['x', 3], hidden: 'no', sort: 'weird' }), { order: ['x'], hidden: [], sort: 'custom', dismissed: [] })
})

test('sorting', () => {
  const ids = (r: ProjectRowInfo[]) => r.map((x) => x.id).join('')
  assert.equal(ids(sortProjects(rows, { order: [], hidden: [], sort: 'name', dismissed: [] })), 'abcd')
  assert.equal(ids(sortProjects(rows, { order: [], hidden: [], sort: 'recent', dismissed: [] })), 'cabd')
  assert.equal(ids(sortProjects(rows, { order: [], hidden: [], sort: 'status', dismissed: [] })), 'bdac')
  // Custom: unknown projects first (newest first), then the saved order.
  assert.equal(ids(sortProjects(rows, { order: ['d', 'b'], hidden: [], sort: 'custom', dismissed: [] })), 'cadb')
})

test('hiding and filtering', () => {
  const prefs = { order: [], hidden: ['b'], sort: 'name' as const, dismissed: [] }
  assert.deepEqual(arrangeProjects(rows, prefs).map((r) => r.id), ['a', 'c', 'd'])
  assert.deepEqual(arrangeProjects(rows, prefs, { showHidden: true }).map((r) => r.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(arrangeProjects(rows, prefs, { filter: 'sleeping' }).map((r) => r.id), ['c'])
  assert.deepEqual(filterCounts(rows, prefs), { all: 3, failing: 0, building: 1, sleeping: 1, online: 1 })
})

import { failureMatters, formatUsd, projectCosts } from '../src/model.ts'

test('costs from usage estimates', () => {
  const c = projectCosts([
    { projectId: 'p', measurement: 'MEMORY_USAGE_GB', estimatedValue: 43200 }, // 1 GB for a month
    { projectId: 'p', measurement: 'CPU_USAGE', estimatedValue: 21600 }, // half a vCPU for a month
    { projectId: 'p', measurement: 'NETWORK_TX_GB', estimatedValue: 10 },
    { projectId: 'q', measurement: 'NETWORK_RX_GB', estimatedValue: 99 }, // ingress is free
  ])
  assert.equal(c.p.toFixed(2), '20.50')
  assert.equal(c.q, undefined)
  assert.equal(formatUsd(3.456), '$3.46')
  assert.equal(formatUsd(0.001), '<$0.01')
  assert.equal(formatUsd(1234.5), '$1,235')
  assert.equal(formatUsd(null), '—')
  const rowsC = [
    { id: 'a', name: 'a', status: null, lastDeployAt: null, cost: 1 },
    { id: 'b', name: 'b', status: null, lastDeployAt: null, cost: 9 },
    { id: 'c', name: 'c', status: null, lastDeployAt: null },
  ]
  assert.deepEqual(sortProjects(rowsC, { order: [], hidden: [], sort: 'cost', dismissed: [] }).map((r) => r.id), ['b', 'a', 'c'])
})

test('which failures still matter', () => {
  const now = Date.parse('2026-03-01T00:00:00Z')
  const d = (createdAt: string, status: 'FAILED' | 'SUCCESS' = 'FAILED') => ({ id: 'd1', status, createdAt })
  assert.equal(failureMatters(d('2026-02-28T00:00:00Z'), { dismissed: [], staleDays: 7, now }), true)
  assert.equal(failureMatters(d('2026-01-01T00:00:00Z'), { dismissed: [], staleDays: 7, now }), false)
  assert.equal(failureMatters(d('2026-01-01T00:00:00Z'), { dismissed: [], staleDays: 0, now }), true)
  assert.equal(failureMatters(d('2026-02-28T00:00:00Z'), { dismissed: ['d1'], staleDays: 7, now }), false)
  assert.equal(failureMatters(d('2026-02-28T00:00:00Z', 'SUCCESS'), { dismissed: [], staleDays: 7, now }), false)
})
