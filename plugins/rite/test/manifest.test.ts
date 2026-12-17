// The manifest, the module the UI switches and the plugin folder agree; and the plugin ships
// none of rite's source (only the binary its build script makes, in the gitignored bin/).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODULE } from '../src/model.ts'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(readFileSync(join(root, 'quadflow-plugin.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const c = manifest.contributes

test('the UI switches the module that gates the terminal environment', () => {
  const te = c.terminalEnvironment
  assert.equal(`${manifest.id}.${te.requires}`, MODULE)
  assert.ok(c.agentContextDocs.some((d: { id: string; file: string }) => d.id === te.requires && existsSync(join(root, d.file))))
  assert.deepEqual(te.path, ['bin/rite'])
  assert.deepEqual(te.programs, ['rite'])
  assert.equal(te.env.RITE_AGENT, '{terminalName}')
  assert.ok(manifest.permissions.includes('terminal:env'))
})

test('versions agree and the rite pin is complete', () => {
  assert.equal(manifest.version, pkg.version)
  const pin = pkg.quadflow.rite
  assert.equal(pin.crate, 'rite-chat')
  assert.ok(pin.version || (pin.git && /^[0-9a-f]{40}$/.test(pin.rev)))
  assert.equal(pkg.quadflow.bundle, 'none')
})

test('the sidecar ships for every platform and stays out of the PATH folder', () => {
  for (const [target, path] of Object.entries(manifest.sidecar.binaries as Record<string, string>)) {
    assert.ok(path.startsWith('bin/rite-sidecar'), target)
    assert.ok(!path.startsWith('bin/rite/'), `${target}: the sidecar must not be on the agents' PATH`)
  }
})

test('no rite source in the plugin', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      ['node_modules', 'bin', 'dist', 'target'].includes(e.name) ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
    )
  const files = walk(root).map((f) => f.slice(root.length + 1).replace(/\\/g, '/'))
  assert.ok(!files.some((f) => f.endsWith('.rs') && !f.startsWith('sidecar/')), files.join('\n'))
})

test('agent hooks: same switch, every hook runs the staged sidecar quietly', () => {
  const al = c.agentLaunch
  assert.equal(al.requires, c.terminalEnvironment.requires)
  assert.ok(manifest.permissions.includes('agents:settings'))
  assert.deepEqual(al.programs, ['bin/rite-sidecar', 'bin/rite/rite'])
  const s = al.providers['claude-code'].settings
  assert.equal(s.env.RITE_AGENT, '{agentName}')
  assert.equal(s.env.RITE_HOOK_RITE, '{program:bin/rite/rite}')
  assert.equal(s.env.RITE_HOOK_HOLD, '{setting:holdForMessages}')
  assert.ok(c.settings.properties.holdForMessages.default === false)
  const events: Record<string, string> = { UserPromptSubmit: 'prompt', PostToolUse: 'tool', Stop: 'stop', SessionEnd: 'end' }
  assert.deepEqual(Object.keys(s.hooks).sort(), Object.keys(events).sort())
  for (const [event, arg] of Object.entries(events)) {
    const [h] = s.hooks[event][0].hooks
    assert.equal(h.type, 'command')
    assert.equal(h.command, `"{program:bin/rite-sidecar}" hook ${arg}`)
    assert.ok(h.timeout > 0 && h.timeout <= 10)
  }
})
