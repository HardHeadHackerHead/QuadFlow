// node --test --experimental-strip-types plugins/rite/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  colorSlot,
  dmChannel,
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
