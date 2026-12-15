import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SHELL_TIMEOUT_MS, formatLimit, shellTiming, stillTicking } from '../src/rows/toolTime.ts'

const at = '2026-12-15T10:00:00.000Z'
const t0 = Date.parse(at)

test('shell timing: the timeout a command set, only for shell tools in the foreground', () => {
  assert.deepEqual(shellTiming({ name: 'Bash', at, input: { command: 'npm test', timeout: 600000 } }), { timeoutMs: 600000, startedAt: t0 })
  assert.deepEqual(shellTiming({ name: 'PowerShell', at: null, input: { command: 'ls' } }), { timeoutMs: null, startedAt: null })
  assert.equal(shellTiming({ name: 'Bash', at, input: { command: 'srv', run_in_background: true, timeout: 5000 } }), null)
  assert.equal(shellTiming({ name: 'Read', at, input: { file_path: 'x', timeout: 5 } }), null)
  assert.equal(shellTiming({ name: 'Bash', at, input: { command: 'x', timeout: 'soon' } })?.timeoutMs, null)
})

test('a call with no result stops ticking shortly after its limit (interrupted)', () => {
  const t = { timeoutMs: 60_000, startedAt: t0 }
  assert.equal(stillTicking(t, t0 + 59_000), true)
  assert.equal(stillTicking(t, t0 + 89_000), true)
  assert.equal(stillTicking(t, t0 + 91_000), false)
  assert.equal(stillTicking({ timeoutMs: null, startedAt: t0 }, t0 + DEFAULT_SHELL_TIMEOUT_MS), true)
  assert.equal(stillTicking({ timeoutMs: null, startedAt: null }, t0), false)
})

test('limits read short', () => {
  assert.deepEqual([45_000, 90_000, 120_000, 600_000, 3_600_000, 5_400_000].map(formatLimit), ['45s', '1m 30s', '2m', '10m', '1h', '1h 30m'])
})
