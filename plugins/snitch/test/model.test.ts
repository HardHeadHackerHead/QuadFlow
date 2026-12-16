// node --test --experimental-strip-types plugins/snitch/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginAgentContextState } from '@quadflow/plugin-api'
import {
  UPDATE_CHECK_MS,
  anyGroupOn,
  availableLaunches,
  dueForCheck,
  isFindingsFile,
  isRootReport,
  parseCommit,
  reportKind,
  skillActive,
  sortReports,
  touchesReports,
  updateOffer,
} from '../src/model.ts'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

function state(active: string[], modules: { id: string; enabled?: boolean; global?: boolean }[] = []): PluginAgentContextState {
  return {
    modules: modules.map((m) => ({ id: m.id, title: m.id, enabled: !!m.enabled, global: !!m.global, skills: 1 })),
    skills: ['snitch-router', 'snitch-security', 'snitch-ux', 'snitch-aws', 'snitch-to-issues'].map((id) => ({
      id,
      requires: [],
      requiresAny: [],
      source: null,
      active: active.includes(id),
    })),
    sources: [],
  }
}

test('root reports are matched by name only', () => {
  for (const n of ['SECURITY_AUDIT_REPORT.md', 'SECURITY_AUDIT_REPORT.sarif', 'UX_REVIEW.md', 'SEO_AUDIT_REPORT_brand-a.md', 'BLUEPRINT.md', 'STOREREADY_REPORT.md']) {
    assert.ok(isRootReport(n), n)
  }
  for (const n of ['README.md', 'REPORT.md', 'report.md', 'CHANGELOG.md', 'SECURITY_AUDIT_REPORT.md.bak', 'notes_REPORT.md']) {
    assert.ok(!isRootReport(n), n)
  }
  assert.ok(isFindingsFile('site/SEO_AUDIT_REPORT.md') && isFindingsFile('site/drift-baseline.json'))
  assert.ok(!isFindingsFile('site/screenshots/f1.png') && !isFindingsFile('site/screenshots-2026-01-01/x.md'))
  assert.equal(reportKind('a/B.MD'), 'markdown')
  assert.equal(reportKind('x.sarif'), 'other')
})

test('changed paths that touch reports', () => {
  const root = 'C:\\proj'
  assert.ok(touchesReports('C:\\proj\\UX_REVIEW.md', root))
  assert.ok(touchesReports('C:/proj/snitchfindings/site/X.md', root))
  assert.ok(!touchesReports('C:\\proj\\src\\UX_REVIEW.md', root))
  assert.ok(!touchesReports('C:\\proj\\node_modules\\x.js', root))
})

test('reports sort newest first', () => {
  const r = sortReports([
    { path: 'b.md', kind: 'markdown', size: 1, modifiedAt: 1 },
    { path: 'a.md', kind: 'markdown', size: 1, modifiedAt: 2 },
    { path: 'c.md', kind: 'markdown', size: 1, modifiedAt: 2 },
  ])
  assert.deepEqual(r.map((x) => x.path), ['a.md', 'c.md', 'b.md'])
})

test('launch buttons follow the active skills', () => {
  assert.deepEqual(availableLaunches(null), [])
  const s = state(['snitch-router', 'snitch-security', 'snitch-aws'])
  assert.deepEqual(availableLaunches(s).map((l) => l.skill), ['snitch-router', 'snitch-security', 'snitch-aws'])
  assert.deepEqual(availableLaunches(s, true).map((l) => l.id), ['router', 'security'])
  assert.ok(!skillActive(s, 'snitch-to-issues'))
  assert.ok(!anyGroupOn(state([], [{ id: 'snitch.audits' }])))
  assert.ok(anyGroupOn(state([], [{ id: 'snitch.audits', global: true }])))
})

test('update check: daily, per pin, offers only a different commit', () => {
  const now = 1_000_000_000_000
  assert.ok(dueForCheck(null, A, now))
  const check = { checkedAt: now, ref: A, latest: { sha: B, date: null, message: 'x' } }
  assert.ok(!dueForCheck(check, A, now + 1000))
  assert.ok(dueForCheck(check, A, now + UPDATE_CHECK_MS))
  assert.ok(dueForCheck(check, B, now + 1000), 'a moved pin checks again')
  assert.equal(updateOffer(check, A)?.sha, B)
  assert.equal(updateOffer({ ...check, latest: { sha: A, date: null, message: null } }, A), null)
  assert.equal(updateOffer(check, B), null, 'a check made for another pin offers nothing')
})

test('GitHub commit answers', () => {
  assert.deepEqual(parseCommit({ sha: A, commit: { message: 'first line\nmore', committer: { date: '2026-12-09T14:50:55Z' } } }), {
    sha: A,
    date: '2026-12-09T14:50:55Z',
    message: 'first line',
  })
  assert.equal(parseCommit({ sha: 'main' }), null)
  assert.equal(parseCommit(null), null)
  assert.equal(parseCommit({ message: 'API rate limit exceeded' }), null)
})
