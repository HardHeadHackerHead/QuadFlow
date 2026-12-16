/**
 * The live reader must not stop for good when one read never answers (a background window), and
 * must recover from a failed read.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SessionFollower, type FollowState } from '../src/session.ts'

const line = (id: string, text: string) =>
  JSON.stringify({ type: 'user', uuid: id, timestamp: '2026-12-16T00:00:00.000Z', message: { role: 'user', content: text } }) + '\n'

function fakeCtx(file: { text: string }, readRange: (offset: number) => Promise<unknown> | null) {
  const enc = new TextEncoder()
  const real = (offset: number) => {
    const bytes = enc.encode(file.text)
    const text = new TextDecoder().decode(bytes.subarray(offset))
    return { text, offset, nextOffset: bytes.length, size: bytes.length, eof: true, truncated: false }
  }
  return {
    agents: { sessionFile: async () => ({ path: '/h/s.jsonl', homePath: '.claude/projects/p/s.jsonl' }) },
    fs: {
      tail: async () => real(0),
      readRange: async (_p: string, _s: string, o: { offset: number }) => (readRange(o.offset) ?? real(o.offset)),
      watch: () => () => {},
      list: async () => [],
      readText: async () => {
        throw new Error('none')
      },
    },
  } as never
}

const userTexts = (s: FollowState | null) => (s?.transcript.items ?? []).filter((i) => i.kind === 'user').map((i) => (i as { text: string }).text)

test('a read that never answers does not stop the follower', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const file = { text: line('a', 'first') }
  let hang = true
  let state: FollowState | null = null
  const f = new SessionFollower(fakeCtx(file, () => (hang ? new Promise(() => {}) : null)), { providerId: 'claude-code', sessionId: 's', cwd: '/p' }, (s) => (state = s))
  for (let i = 0; i < 20; i++) await Promise.resolve()
  assert.deepEqual(userTexts(state), ['first'])
  file.text += line('b', 'from the phone')
  hang = false
  // The hung read times out; the next poll reads again.
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(5000)
    for (let j = 0; j < 20; j++) await Promise.resolve()
  }
  assert.deepEqual(userTexts(state), ['first', 'from the phone'])
  f.stop()
})

test('a failed read is recovered from on the next poll', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const file = { text: line('a', 'first') }
  let fail = true
  let state: FollowState | null = null
  const f = new SessionFollower(fakeCtx(file, () => (fail ? Promise.reject(new Error('busy')) : null)), { providerId: 'claude-code', sessionId: 's', cwd: '/p' }, (s) => (state = s))
  for (let i = 0; i < 20; i++) await Promise.resolve()
  assert.equal(state!.status.kind, 'error')
  file.text += line('b', 'later')
  fail = false
  t.mock.timers.tick(3000)
  for (let j = 0; j < 20; j++) await Promise.resolve()
  assert.equal(state!.status.kind, 'live')
  assert.deepEqual(userTexts(state), ['first', 'later'])
  f.stop()
})
