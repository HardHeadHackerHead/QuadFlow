// The manifest, the UI's groups and launch buttons, and the plugin folder agree; and the plugin
// ships none of Snitch's files (they are downloaded from Snitch's repository).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GROUPS, LAUNCHES, OWN_SKILLS, REF_SETTING, ROUTER_SKILL, SKILLS, SOURCE_ID, TO_ISSUES_SKILL, VERIFY_SKILL, skillOfFolder } from '../src/model.ts'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(readFileSync(join(root, 'quadflow-plugin.json'), 'utf8'))
const c = manifest.contributes
const source = c.agentSkillSources.find((s: { id: string }) => s.id === SOURCE_ID)
const sourceSkills: { id: string; requires?: string[]; requiresAny?: string[] }[] = source.skills

test('one context module per group, nothing on by default', () => {
  const modules = c.agentContextDocs.map((d: { id: string }) => `${manifest.id}.${d.id}`)
  assert.deepEqual(modules, GROUPS.map((g) => g.module))
  assert.ok(c.agentContextDocs.every((d: { default?: boolean }) => !d.default))
})

test('every source skill belongs to one group; the router to all of them', () => {
  assert.equal(sourceSkills.length, 29)
  for (const s of sourceSkills) {
    if (s.id === ROUTER_SKILL) {
      assert.deepEqual([...(s.requiresAny ?? [])].sort(), GROUPS.map((g) => g.module).sort())
    } else {
      assert.equal(s.requires?.length, 1, s.id)
      assert.ok(GROUPS.some((g) => g.module === s.requires![0]), s.id)
    }
  }
})

test('launch buttons start declared skills', () => {
  const ids = new Set(sourceSkills.map((s) => s.id))
  for (const l of LAUNCHES) assert.ok(ids.has(l.skill), l.skill)
})

test('the skill table matches the manifest: every skill, its group and its folder', () => {
  assert.deepEqual(SKILLS.map((s) => s.id).sort(), sourceSkills.map((s) => s.id).sort())
  for (const s of sourceSkills as { id: string; path?: string; requires?: string[] }[]) {
    const info = SKILLS.find((x) => x.id === s.id)!
    assert.equal(info.module, s.requires?.[0] ?? null, s.id)
    assert.equal(skillOfFolder(s.path ?? s.id), s.id)
    assert.ok(info.description.length > 10 && info.description.length < 120, s.id)
  }
})

test('pinned commit, its setting, the excluded MCP config and the permissions', () => {
  assert.match(source.ref, /^[0-9a-f]{40}$/)
  assert.equal(source.refSetting, REF_SETTING)
  assert.equal(c.settings.properties[REF_SETTING].type, 'string')
  assert.ok(source.exclude.includes('snitch-cloudflare/.mcp.json'))
  assert.ok(manifest.permissions.includes('network:codeload.github.com'))
  assert.ok(manifest.permissions.includes('network:api.github.com'))
})

test('our own skills need Audits and Issues', () => {
  for (const id of [TO_ISSUES_SKILL, VERIFY_SKILL]) {
    const ours = c.agentSkills.find((s: { id: string }) => s.id === id)
    assert.deepEqual(ours.requires, ['snitch.audits', 'issues'], id)
    const md = readFileSync(join(root, ours.file), 'utf8')
    assert.match(md, new RegExp(`^---\nname: ${id}\n`), id)
  }
})

test('permissions of 1.1: git, issues, providers, .gitignore; API 1.9 with feature detection', () => {
  for (const p of ['shell:exec:git', 'data:issues:read', 'agents:read', 'fs:write:project', 'fs:read:project', 'agents:launch']) {
    assert.ok(manifest.permissions.includes(p), p)
  }
  assert.equal(manifest.apiVersion, '^1.9.0')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, manifest.version)
})

test('the plugin folder holds no Snitch files', () => {
  const skills = readdirSync(join(root, 'skills'))
  assert.deepEqual(skills.sort(), [...OWN_SKILLS].sort(), 'only our own skills are bundled')
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      if (n === 'node_modules' || n === 'dist') return []
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  for (const f of walk(root)) {
    assert.ok(!/snitch-(security|ux|ada|marketing|router)[\\/]SKILL\.md$/.test(f), f)
    assert.ok(!f.endsWith('.mcp.json'), f)
  }
})
