// When an idle agent is woken for messages (src/wake.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_PER_WINDOW, MIN_GAP_MS, RETRY_MS, SETTLE_MS, decide, memory, nudgeText, record, type Pending } from '../src/wake.ts'

const T = 1_800_000_000_000
const msg = (id: string, from = 'golden-owl', channel: string | null = null): Pending => ({ id, from, channel })

test('only an idle agent that has settled is woken', () => {
  const m = memory()
  assert.equal(decide('busy', T - 60_000, [msg('01A')], m, T).kind, 'wait')
  assert.equal(decide('unknown', T - 60_000, [msg('01A')], m, T).kind, 'wait')
  assert.equal(decide('idle', T - SETTLE_MS + 1, [msg('01A')], m, T).kind, 'wait')
  const d = decide('idle', T - SETTLE_MS, [msg('01A')], m, T)
  assert.equal(d.kind, 'nudge')
  assert.deepEqual(d.kind === 'nudge' && d.messages.map((x) => x.id), ['01A'])
})

test('no messages, or only ones it was already woken for: nothing', () => {
  const m = memory()
  assert.equal(decide('idle', T - 60_000, [], m, T).kind, 'wait')
  record(m, [msg('01A')], T - 10 * 60_000, T - 10 * 60_000 - 60_000)
  assert.equal(decide('idle', T - 60_000, [msg('01A')], m, T).kind, 'wait')
  const d = decide('idle', T - 60_000, [msg('01A'), msg('01B')], m, T)
  assert.deepEqual(d.kind === 'nudge' && d.messages.map((x) => x.id), ['01B'])
})

test('after a nudge it waits for the agent to take a turn', () => {
  const m = memory()
  record(m, [msg('01A')], T, T - 60_000)
  const later = T + MIN_GAP_MS + 1
  // The turn the nudge started has not ended yet (still the idle from before the nudge).
  assert.equal(decide('idle', T - 5_000, [msg('01B')], m, later).kind, 'wait')
  // It answered and went idle again: the next message wakes it.
  assert.equal(decide('idle', T + 3_000, [msg('01B')], m, later + SETTLE_MS).kind, 'nudge')
  // A nudge that never started a turn is retried once after RETRY_MS…
  assert.equal(decide('idle', T - 5_000, [msg('01B')], m, T + RETRY_MS).kind, 'nudge')
  record(m, [msg('01B')], T + RETRY_MS, T - 5_000)
  assert.equal(m.retried, true)
  // …and not again, however long it stays that way.
  assert.equal(decide('idle', T - 5_000, [msg('01C')], m, T + 10 * RETRY_MS).kind, 'wait')
  // A real turn resets it.
  const back = T + RETRY_MS + 60_000
  assert.equal(decide('idle', back, [msg('01C')], m, back + SETTLE_MS).kind, 'nudge')
  record(m, [msg('01C')], back + SETTLE_MS, back)
  assert.equal(m.retried, false)
})

test('a busy agent (mid-turn, a permission prompt or a question open) is never typed into', () => {
  const m = memory()
  for (const later of [SETTLE_MS, RETRY_MS, 10 * RETRY_MS]) {
    assert.equal(decide('busy', T, [msg('01A')], m, T + later).kind, 'wait')
  }
})

test('at most once per gap and MAX_PER_WINDOW per hour, then capped', () => {
  const m = memory()
  record(m, [msg('01A')], T, T - 60_000)
  assert.equal(decide('idle', T + 3_000, [msg('01B')], m, T + MIN_GAP_MS - 1).kind, 'wait')
  const c = memory()
  for (let i = 0; i < MAX_PER_WINDOW; i++) record(c, [msg(`0${i}`)], T + i * MIN_GAP_MS, T + i * MIN_GAP_MS - 60_000)
  const now = T + MAX_PER_WINDOW * MIN_GAP_MS
  assert.equal(decide('idle', now - SETTLE_MS, [msg('ZZ')], c, now).kind, 'capped')
  // An hour after the first ones, it frees up again.
  const much = T + 61 * 60_000 + MAX_PER_WINDOW * MIN_GAP_MS
  assert.equal(decide('idle', much - SETTLE_MS, [msg('ZZ')], c, much).kind, 'nudge')
})

test('the nudge names senders, never message text, and is one line', () => {
  const t = nudgeText('mighty-rabbit', [msg('1'), msg('2', 'b', 'quadcode'), msg('3', 'b', 'quadcode')])
  assert.ok(t.startsWith('rite: 3 new messages for you (@mighty-rabbit) from @golden-owl (direct), @b in #quadcode.'), t)
  assert.ok(t.includes('rite inbox --all --mark-read'))
  assert.ok(!/[\r\n]/.test(t))
  assert.ok(!/[\r\n]/.test(nudgeText('a', [msg('1', 'evil\nname')])))
})
