// node --test --experimental-strip-types "scripts/unit/*.test.ts"  (part of npm run check)
// History tile (src/plugins/core/historyModel.ts): session names, live states, grouping, filters.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  groupRows,
  inProject,
  liveState,
  matchesQuery,
  resolveName,
  visibleRows,
  type HistoryRow,
} from '../../src/plugins/core/historyModel.ts'

const NOW = new Date(2026, 11, 15, 14, 0, 0).getTime()
const H = 3_600_000

function row(o: Partial<HistoryRow> & { key: string }): HistoryRow {
  return {
    providerId: 'claude-code',
    sessionId: o.key,
    cwd: null,
    modifiedAt: NOW,
    sizeBytes: 100,
    live: 'closed',
    terminalId: null,
    name: { name: o.key, from: 'agent' },
    subtitle: null,
    empty: false,
    pending: false,
    ...o,
  }
}

test('liveState: no terminal, exited, needs you, idle, running', () => {
  assert.equal(liveState(null), 'closed')
  assert.equal(liveState({ hasExited: true, needsAttention: true }), 'ended')
  assert.equal(liveState({ needsAttention: true, isIdle: true }), 'attention')
  assert.equal(liveState({ isIdle: true }), 'idle')
  assert.equal(liveState({}), 'running')
})

test('resolveName: rename > terminal title > saved title > agent title > first prompt > untitled', () => {
  const preview = { title: 'Agent title', firstPrompt: 'first prompt', empty: false }
  assert.deepEqual(resolveName({ saved: { t: 'Mine', s: 'manual' }, terminalTitle: 'Term', preview }), { name: 'Mine', from: 'rename' })
  assert.deepEqual(resolveName({ saved: { t: 'Auto', s: 'auto' }, terminalTitle: 'Term', preview }), { name: 'Term', from: 'terminal' })
  assert.deepEqual(resolveName({ saved: { t: 'Auto', s: 'auto' }, terminalTitle: '  ', preview }), { name: 'Auto', from: 'quadflow' })
  assert.deepEqual(resolveName({ preview }), { name: 'Agent title', from: 'agent' })
  assert.deepEqual(resolveName({ preview: { ...preview, title: null } }), { name: 'first prompt', from: 'prompt' })
  assert.deepEqual(resolveName({}), { name: 'Untitled session', from: 'none' })
})

test('groupRows: open first (needs you on top), then by day, each row once', () => {
  const rows = [
    row({ key: 'old', modifiedAt: NOW - 60 * 24 * H }),
    row({ key: 'today', modifiedAt: NOW - 2 * H }),
    row({ key: 'running', live: 'running', modifiedAt: NOW - H }),
    row({ key: 'needs', live: 'attention', modifiedAt: NOW - 5 * H }),
    row({ key: 'yesterday', modifiedAt: NOW - 20 * H }),
    row({ key: 'week', modifiedAt: NOW - 3 * 24 * H }),
    row({ key: 'month', modifiedAt: NOW - 20 * 24 * H }),
  ]
  const g = groupRows(rows, NOW)
  assert.deepEqual(
    g.map((x) => [x.id, x.rows.map((r) => r.key)]),
    [
      ['open', ['needs', 'running']],
      ['today', ['today']],
      ['yesterday', ['yesterday']],
      ['week', ['week']],
      ['month', ['month']],
      ['older', ['old']],
    ],
  )
  assert.equal(g.reduce((n, x) => n + x.rows.length, 0), rows.length)
  assert.deepEqual(groupRows([], NOW), [])
})

test('visibleRows: empty sessions hidden unless asked, open ones always shown; search', () => {
  const rows = [
    row({ key: 'a', name: { name: 'Token Spend plugin', from: 'quadflow' }, subtitle: 'My friend Bob has a tool' }),
    row({ key: 'b', empty: true }),
    row({ key: 'c', empty: true, live: 'idle' }),
  ]
  assert.deepEqual(visibleRows(rows, { query: '', showEmpty: false }).map((r) => r.key), ['a', 'c'])
  assert.deepEqual(visibleRows(rows, { query: '', showEmpty: true }).map((r) => r.key), ['a', 'b', 'c'])
  assert.ok(matchesQuery(rows[0], 'bob TOKEN'))
  assert.ok(!matchesQuery(rows[0], 'bob reckon'))
  assert.ok(matchesQuery(rows[1], 'b'))
})

test('inProject: root, inside, sibling with a shared prefix, separators and case', () => {
  const root = 'C:\\Users\\me\\Quads Lab\\QuadCode'
  assert.ok(inProject('c:/users/me/quads lab/quadcode/', root))
  assert.ok(inProject('C:\\Users\\me\\Quads Lab\\QuadCode\\.claude\\worktrees\\a1', root))
  assert.ok(!inProject('C:\\Users\\me\\Quads Lab\\QuadCode2', root))
  assert.ok(!inProject(null, root))
})
