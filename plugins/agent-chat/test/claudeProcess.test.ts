import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginContext } from '@quadflow/plugin-api'
import { configDirOf, parseProcessEntry, watchClaudeProcess } from '../src/providers/claudeProcess.ts'

const A = '0f8fad5b-d9cb-469f-a165-70867728950e'
const B = '1f8fad5b-d9cb-469f-a165-70867728950e'
const C = '2f8fad5b-d9cb-469f-a165-70867728950e'

test('registry entries and config dir', () => {
  assert.deepEqual(parseProcessEntry(JSON.stringify({ pid: 42, sessionId: A, cwd: '/p', startedAt: 5, status: 'idle' })), { pid: 42, sessionId: A, cwd: '/p', startedAt: 5 })
  assert.equal(parseProcessEntry(''), null, 'being written')
  assert.equal(parseProcessEntry(JSON.stringify({ pid: 1, sessionId: 'nope' })), null)
  assert.equal(configDirOf('.claude/projects/C--p/x.jsonl'), '.claude')
  assert.equal(configDirOf('.config/claude/projects/-p/x.jsonl'), '.config/claude')
  assert.equal(configDirOf(null), '.claude')
})

/** A fake `~/.claude/sessions` the test edits while the watcher polls it. */
function fakeCtx(files: Map<string, string>): PluginContext {
  const fs = {
    list: async (dir: string) =>
      [...files.keys()].filter((k) => k.startsWith(dir + '/')).map((k) => ({ name: k.slice(dir.length + 1), kind: 'file', size: 1, modifiedAt: 0 })),
    readText: async (p: string) => {
      const t = files.get(p)
      if (t === undefined) throw new Error('not found')
      return t
    },
  }
  return { fs } as unknown as PluginContext
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('follows its own process across /clear, never another terminal', async () => {
  const files = new Map<string, string>()
  const entry = (pid: number, sessionId: string, startedAt = 1) => JSON.stringify({ pid, sessionId, cwd: '/p', startedAt })
  // Another Claude in the same folder, and ours.
  files.set('.claude/sessions/100.json', entry(100, C))
  files.set('.claude/sessions/200.json', entry(200, A))
  const seen: string[] = []
  const stop = watchClaudeProcess(fakeCtx(files), { providerId: 'claude-code', sessionId: A, cwd: '/p' }, (id) => seen.push(id), { pollMs: 5, searchMs: 5 })
  await wait(30)
  // The other terminal clears: not ours.
  files.set('.claude/sessions/100.json', entry(100, '3f8fad5b-d9cb-469f-a165-70867728950e'))
  await wait(30)
  assert.deepEqual(seen, [])
  // Ours clears.
  files.set('.claude/sessions/200.json', entry(200, B))
  await wait(30)
  assert.deepEqual(seen, [B])
  // Our process exits; a new process with a reused pid in another session is not followed.
  files.set('.claude/sessions/200.json', entry(200, C, 999))
  await wait(30)
  stop()
  assert.deepEqual(seen, [B])
})
