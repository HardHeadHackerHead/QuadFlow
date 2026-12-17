// node --test --experimental-strip-types plugins/rite/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  colorSlot,
  colorSlots,
  people,
  presence,
  rows,
  tokens,
  dmChannel,
  dmPair,
  dmPeer,
  folderName,
  initials,
  isMyDm,
  mentions,
  myName,
  projectChannel,
  sendTarget,
  shortDuration,
  shortPattern,
  sortChannels,
  threads,
  type RiteMessage,
} from '../src/model.ts'

const msg = (id: string, extra: Partial<RiteMessage> = {}): RiteMessage => ({
  id,
  ts: '2026-12-17T03:00:00Z',
  agent: 'swift-falcon',
  channel: 'general',
  body: id,
  ...extra,
})

test('DM channels are named like rite names them and read from either side', () => {
  assert.equal(dmChannel('quiet-otter', 'dhack'), '_dm_dhack_quiet-otter')
  assert.equal(dmPeer('_dm_dhack_quiet-otter', 'dhack'), 'quiet-otter')
  assert.equal(dmPeer('_dm_dhack_quiet-otter', 'quiet-otter'), 'dhack')
  assert.equal(dmPeer('general', 'dhack'), null)
  assert.ok(isMyDm('_dm_dhack_quiet-otter', 'dhack'))
  assert.ok(!isMyDm('_dm_bold-raven_quiet-otter', 'dhack'))
  assert.equal(sendTarget('_dm_dhack_quiet-otter', 'dhack'), '@quiet-otter')
  assert.equal(sendTarget('quadcode', 'dhack'), 'quadcode')
})

test('a DM channel names its two agents', () => {
  assert.deepEqual(dmPair('_dm_bold-raven_quiet-otter'), ['bold-raven', 'quiet-otter'])
  assert.equal(dmPair('general'), null)
  assert.equal(dmPair('_dm_x'), null)
})

test('the project channel is a valid rite channel name, from the folder', () => {
  assert.equal(folderName('C:\\work\\My App\\'), 'My App')
  assert.equal(folderName('/home/u/quad-code'), 'quad-code')
  assert.equal(folderName(null), null)
  assert.equal(projectChannel(folderName('C:\\work\\Quads Lab\\QuadCode')), 'quadcode')
  assert.equal(projectChannel('QuadCode'), 'quadcode')
  assert.equal(projectChannel('My App (v2)'), 'my-app-v2')
  assert.equal(projectChannel('  '), null)
  assert.equal(projectChannel(null), null)
  assert.ok(projectChannel('x'.repeat(80))!.length <= 40)
})

test('mentions use rite’s list, or a whole @name in the body', () => {
  assert.ok(mentions({ body: 'hi', mentions: ['dhack'] }, 'dhack'))
  assert.ok(mentions({ body: 'ping @dhack, look' }, 'dhack'))
  assert.ok(mentions({ body: '@DHack ok' }, 'dhack'))
  assert.ok(!mentions({ body: 'ping @dhack-bot' }, 'dhack'))
  assert.ok(!mentions({ body: 'mail dhack@x.com' }, 'dhack'))
})

test('channels: project first, then general, then by activity; only my DMs; no claims log', () => {
  const sorted = sortChannels(
    [
      { name: 'claims', last_activity: '2026-12-17T05:00:00Z' },
      { name: 'other', last_activity: '2026-12-17T04:00:00Z' },
      { name: 'general', last_activity: '2026-12-17T01:00:00Z' },
      { name: 'quadcode', last_activity: '2026-12-17T00:00:00Z' },
      { name: 'older', last_activity: '2026-12-16T00:00:00Z' },
      { name: '_dm_dhack_quiet-otter', last_activity: '2026-12-17T02:00:00Z' },
      { name: '_dm_bold-raven_quiet-otter', last_activity: '2026-12-17T03:00:00Z' },
    ],
    'dhack',
    'quadcode',
  )
  assert.deepEqual(sorted.channels.map((c) => c.name), ['quadcode', 'general', 'other', 'older'])
  assert.deepEqual(sorted.dms.map((c) => c.name), ['_dm_dhack_quiet-otter'])
  assert.deepEqual(sorted.others.map((c) => c.name), ['_dm_bold-raven_quiet-otter'])
})

test('replies are grouped under the message they answer, even nested', () => {
  const t = threads([
    msg('a'),
    msg('b', { reply_to: 'a' }),
    msg('c'),
    msg('d', { reply_to: 'b' }),
    msg('e', { reply_to: 'missing' }),
  ])
  assert.deepEqual(t.map((x) => [x.root.id, x.replies.map((r) => r.id)]), [
    ['a', ['b', 'd']],
    ['c', []],
    ['e', []],
  ])
})

test('claim patterns are shown relative to the project, case-insensitively on Windows', () => {
  assert.equal(shortPattern('C:/work/app/src/**', 'C:\\work\\app'), 'src/**')
  assert.equal(shortPattern('c:/Work/App/src/a.rs', 'C:\\work\\app'), 'src/a.rs')
  assert.equal(shortPattern('/home/u/app/src', '/home/u/app'), 'src')
  assert.equal(shortPattern('/home/u/App/src', '/home/u/app'), '/home/u/App/src')
  assert.equal(shortPattern('port://1420', '/home/u/app'), 'port://1420')
  assert.equal(shortPattern('C:/elsewhere/x', 'C:/work/app'), 'C:/elsewhere/x')
})

test('small formatting helpers', () => {
  assert.equal(shortDuration(42), '42 s')
  assert.equal(shortDuration(600), '10 min')
  assert.equal(shortDuration(7200), '2 h')
  assert.equal(shortDuration(null), '')
  assert.equal(initials('swift-falcon'), 'SF')
  assert.equal(initials('dhack'), 'DH')
  assert.equal(colorSlot('swift-falcon'), colorSlot('swift-falcon'))
  assert.ok(colorSlot('x') >= 0 && colorSlot('x') < 8)
  assert.equal(myName('', 'dhack'), 'dhack')
  assert.equal(myName('bob', 'dhack'), 'bob')
  assert.equal(myName(undefined, undefined), 'me')
})

test('every agent in a small team gets its own colour', () => {
  const slots = colorSlots(['swift-falcon', 'quiet-otter', 'bold-raven', 'lucky-moth', 'quiet-otter'])
  assert.equal(slots.size, 4)
  assert.equal(new Set(slots.values()).size, 4)
})

test('presence from last seen', () => {
  const now = Date.parse('2026-12-17T12:00:00Z')
  assert.equal(presence('2026-12-17T11:55:00Z', now), 'active')
  assert.equal(presence('2026-12-17T11:00:00Z', now), 'idle')
  assert.equal(presence('2026-12-17T08:00:00Z', now), 'gone')
  assert.equal(presence(null, now), 'gone')
})

test('people: claim holders first, you left out, gone holders kept', () => {
  const list = people(
    [
      { name: 'dhack', last_seen: '2026-12-17T11:59:00Z' },
      { name: 'quiet-otter', last_seen: '2026-12-17T11:58:00Z' },
      { name: 'swift-falcon', last_seen: '2026-12-17T11:00:00Z' },
    ],
    [{ agent: 'swift-falcon', message: 'tests' }],
    [
      { agent: 'swift-falcon', patterns: ['src/**'] },
      { agent: 'lucky-moth', patterns: ['docs/**'], stale: true },
    ],
    'dhack',
  )
  assert.deepEqual(list.map((p) => p.name), ['swift-falcon', 'lucky-moth', 'quiet-otter'])
  assert.equal(list[0].status, 'tests')
  assert.equal(list[1].claims[0].stale, true)
})

test('rows: a quick follow-up from the same agent continues; days are marked', () => {
  const now = new Date('2026-12-17T12:00:00Z')
  const r = rows(
    [
      msg('a', { ts: '2026-12-16T10:00:00Z' }),
      msg('b', { ts: '2026-12-17T10:00:00Z' }),
      msg('c', { ts: '2026-12-17T10:02:00Z' }),
      msg('d', { ts: '2026-12-17T10:30:00Z' }),
      msg('e', { ts: '2026-12-17T10:31:00Z', agent: 'quiet-otter' }),
    ],
    now,
  )
  assert.deepEqual(r.map((x) => x.continues), [false, false, true, false, false])
  assert.deepEqual(r.map((x) => x.day), ['Yesterday', 'Today', null, null, null])
})

test('tokens: mentions and code are picked out of a body', () => {
  assert.deepEqual(tokens('@swift-falcon can I take `src/api/**`? mail a@b.c'), [
    { kind: 'mention', text: '@swift-falcon' },
    { kind: 'text', text: ' can I take ' },
    { kind: 'code', text: 'src/api/**' },
    { kind: 'text', text: '? mail a@b.c' },
  ])
  assert.deepEqual(tokens('plain'), [{ kind: 'text', text: 'plain' }])
})
