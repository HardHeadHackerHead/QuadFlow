// node --test --experimental-strip-types plugins/snitch/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginAgentContextState } from '@quadflow/plugin-api'
import {
  openReportOf,
  splitPath,
  withOpenReport,
  CLOUD_MODULE,
  UPDATE_CHECK_MS,
  addGitignoreEntries,
  frontmatterDescription,
  gitignoreEntries,
  groupOnForProjectOnly,
  groupSkills,
  launchPrompt,
  parseCompare,
  parseCount,
  relativeTime,
  removeGitignoreEntries,
  reportSkill,
  rerunSkill,
  skillOff,
  staleness,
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
  assert.equal(reportKind('x.sarif'), 'sarif')
  assert.equal(reportKind('x.csv'), 'other')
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
  assert.equal(launchPrompt('snitch-ux'), '/snitch-ux')
  assert.equal(launchPrompt('snitch-ux', '  src/app\n checkout  '), '/snitch-ux src/app checkout')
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

test('reports map to the skill that wrote them; re-run falls back to the router', () => {
  assert.equal(reportSkill('SECURITY_AUDIT_REPORT.md'), 'snitch-security')
  assert.equal(reportSkill('SECURITY_AUDIT_REPORT.sarif'), 'snitch-security')
  assert.equal(reportSkill('UX_REVIEW.md'), 'snitch-ux')
  assert.equal(reportSkill('SEO_AUDIT_REPORT_brand-a.md'), 'snitch-marketing')
  assert.equal(reportSkill('BLUEPRINT.md'), 'snitch-blueprint')
  assert.equal(reportSkill('snitchfindings/example.com/accessibility-report.md'), 'snitch-ada')
  assert.equal(reportSkill('snitchfindings/linux/notes.md'), 'snitch-router', 'no partial-word matches')
  assert.equal(rerunSkill(state(['snitch-router', 'snitch-ux']), 'UX_REVIEW.md'), 'snitch-ux')
  assert.equal(rerunSkill(state(['snitch-router']), 'UX_REVIEW.md'), 'snitch-router')
  assert.equal(rerunSkill(state([]), 'UX_REVIEW.md'), null)
})

test('staleness text', () => {
  const now = Date.UTC(2026, 11, 16)
  const day = 86_400_000
  assert.equal(relativeTime(now - 10_000, now), 'just now')
  assert.equal(relativeTime(now - 5 * 60_000, now), '5 minutes ago')
  assert.equal(relativeTime(now - 3600_000, now), '1 hour ago')
  assert.equal(relativeTime(now - 3 * day, now), '3 days ago')
  assert.equal(relativeTime(now - 65 * day, now), '2 months ago')
  assert.equal(relativeTime(now - 800 * day, now), '2 years ago')
  assert.equal(staleness(now - 3 * day, now, 14), '3 days ago · 14 commits since')
  assert.equal(staleness(now - 3 * day, now, 1), '3 days ago · 1 commit since')
  assert.equal(staleness(now - 3 * day, now, 0), '3 days ago · no commits since')
  assert.equal(staleness(now - 3 * day, now, null), '3 days ago')
  assert.equal(parseCount('14\n'), 14)
  assert.equal(parseCount('fatal: not a git repository'), null)
})

test('SKILL.md frontmatter description', () => {
  assert.equal(frontmatterDescription('---\nname: x\ndescription: "Does a thing."\n---\n# X'), 'Does a thing.')
  assert.equal(frontmatterDescription('---\r\nname: x\r\ndescription: Plain words\r\n---\r\n'), 'Plain words')
  assert.equal(frontmatterDescription('---\ndescription: >\n  folded\n---'), null)
  assert.equal(frontmatterDescription('# no frontmatter'), null)
})

test('groups and their skills', () => {
  assert.deepEqual(groupSkills(CLOUD_MODULE).map((s) => s.id).slice(0, 2), ['snitch-aws', 'snitch-azure'])
  const st = state(['snitch-aws'], [{ id: CLOUD_MODULE, enabled: true }])
  assert.ok(groupOnForProjectOnly(st, CLOUD_MODULE))
  assert.ok(!groupOnForProjectOnly(state([], [{ id: CLOUD_MODULE, enabled: true, global: true }]), CLOUD_MODULE))
  assert.ok(!skillOff(st, 'snitch-aws'), 'hosts before 1.10 report no switches')
  st.skills[3] = { ...st.skills[3], disabled: true }
  assert.ok(skillOff(st, 'snitch-aws'))
})

test('update changelog from the compare API', () => {
  const log = parseCompare(
    {
      total_commits: 3,
      commits: [
        { sha: A, commit: { message: 'older', committer: { date: '2026-12-01T00:00:00Z' } } },
        { sha: B, commit: { message: 'newer\nbody', committer: { date: '2026-12-02T00:00:00Z' } } },
      ],
      files: [
        { filename: 'skills/snitch/SKILL.md' },
        { filename: 'skills/snitch/references/owasp.md' },
        { filename: 'skills/snitch-ux/SKILL.md' },
        { filename: 'skills/snitch-new/SKILL.md' },
        { filename: 'README.md' },
      ],
    },
    A,
    B,
  )!
  assert.equal(log.total, 3)
  assert.deepEqual(log.commits.map((c) => c.message), ['newer', 'older'], 'newest first')
  assert.deepEqual(log.skills, ['snitch-security', 'snitch-ux', 'skills/snitch-new'])
  assert.equal(log.otherFiles, 1)
  assert.equal(parseCompare({ message: 'Not Found' }, A, B), null)
})

test('.gitignore entries are added once and removed again', () => {
  const entries = gitignoreEntries([])
  assert.deepEqual(entries, ['.claude/skills/snitch*/'])
  assert.deepEqual(gitignoreEntries(['.claude/skills', '.agents/skills/']), ['.claude/skills/snitch*/', '.agents/skills/snitch*/'])
  const added = addGitignoreEntries('node_modules/\ndist', entries)!
  assert.equal(added, 'node_modules/\ndist\n\n# Snitch skills, downloaded by QuadFlow (snitchplugin.com)\n.claude/skills/snitch*/\n')
  assert.equal(addGitignoreEntries(added, entries), null)
  assert.equal(addGitignoreEntries('', entries), '# Snitch skills, downloaded by QuadFlow (snitchplugin.com)\n.claude/skills/snitch*/\n')
  assert.ok(addGitignoreEntries('a\r\n', entries)!.includes('\r\n.claude/skills/snitch*/\r\n'), 'keeps CRLF')
  assert.equal(removeGitignoreEntries(added), 'node_modules/\ndist\n')
  assert.equal(removeGitignoreEntries('node_modules/\n'), null)
})

test('the open report lives in the tile instance state next to other keys', () => {
  assert.equal(openReportOf(null), null)
  assert.equal(openReportOf({ report: '' }), null)
  assert.equal(openReportOf({ report: 'snitchfindings/a/UX.md' }), 'snitchfindings/a/UX.md')
  assert.deepEqual(withOpenReport({ other: 1 }, 'X_REPORT.md'), { other: 1, report: 'X_REPORT.md' })
  assert.deepEqual(withOpenReport({ other: 1, report: 'X_REPORT.md' }, null), { other: 1 })
  assert.deepEqual(withOpenReport('junk', null), {})
  assert.deepEqual(splitPath('a/b/c.md'), { name: 'c.md', dir: 'a/b/' })
  assert.deepEqual(splitPath('c.md'), { name: 'c.md', dir: '' })
})
