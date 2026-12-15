import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript, type ChatItem } from '../src/parse.ts'
import { groupItems } from '../src/rows/group.ts'
import { cleanReport, deriveRuns, formatElapsed, groupSummary, handbackReport, notificationStatus, runElapsed, runPath } from '../src/subagents/model.ts'
import { KEY, openAgent, openMain, readPanel, rowMatch, selectRow, stopAgent, type PanelIO } from '../src/subagents/cliPanel.ts'
import type { SubagentThreadData } from '../src/providers/types.ts'

const L = (o: unknown) => JSON.stringify(o)
const T0 = '2026-12-15T10:00:00.000Z'
const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString()

const agentCall = (id: string, toolUseId: string, input: Record<string, unknown>, t = 0) =>
  L({ type: 'assistant', uuid: id, timestamp: at(t), message: { content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input }] } })
const result = (id: string, toolUseId: string, text: string, toolUseResult: unknown, t = 0, isError = false) =>
  L({ type: 'user', uuid: id, timestamp: at(t), message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text, is_error: isError }] }, toolUseResult })
const notification = (id: string, taskId: string, toolUseId: string, status: string, t: number, extra = '') =>
  L({
    type: 'user',
    uuid: id,
    timestamp: at(t),
    origin: { kind: 'task-notification' },
    message: { content: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>${status}</status>\n<summary>Agent "x" ${status}</summary>${extra}\n</task-notification>` },
  })
const handback = (id: string, agentId: string, report: string, t: number) =>
  L({
    type: 'user',
    uuid: id,
    timestamp: at(t),
    isMeta: true,
    origin: { kind: 'peer', from: agentId, senderTaskId: agentId, name: 'Explore', handback: true, handbackReportText: report },
    message: {
      content: `Another Claude session sent a message:\n<agent-message from="${agentId}">\n[Subagent hand-back] The text below is the final report. The report follows:\n  ${report.split('\n').join('\n  ')}\n</agent-message>`,
    },
  })

function parse(lines: string[]) {
  const t = emptyTranscript()
  applyChunk(t, lines.join('\n'))
  return t
}

test('parser: background launch, backgrounded command, run totals, turn_duration, hand-back origin', () => {
  const t = parse([
    agentCall('a', 'tu1', { subagent_type: 'Explore', description: 'look', prompt: 'p' }),
    result('b', 'tu1', 'Async agent launched successfully.\nagentId: ag1', { isAsync: true, status: 'async_launched', agentId: 'ag1', resolvedModel: 'claude-opus-5-5' }),
    L({ type: 'assistant', uuid: 'c', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'npm run check', run_in_background: true } }] } }),
    result('d', 'tu2', '', { stdout: '', backgroundTaskId: 'bq1' }),
    agentCall('e', 'tu3', { subagent_type: 'Plan', description: 'plan' }),
    result('f', 'tu3', 'The plan.\n\nagentId: ag3 (for resuming)\n<usage>total_tokens: 5</usage>', { status: 'completed', agentId: 'ag3', totalDurationMs: 65000, totalTokens: 900, totalToolUseCount: 7 }),
    L({ type: 'system', subtype: 'turn_duration', durationMs: 5, pendingBackgroundAgentCount: 2, timestamp: at(9) }),
    handback('g', 'ag1', 'Found it.', 20),
  ])
  const [a, bash, plan] = t.items.filter((i) => i.kind === 'tool') as Extract<ChatItem, { kind: 'tool' }>[]
  assert.equal(a.result?.async, true)
  assert.equal(a.result?.agentId, 'ag1')
  assert.equal(a.result?.model, 'claude-opus-5-5')
  assert.equal(bash.result?.backgroundTaskId, 'bq1')
  assert.deepEqual(plan.result?.usage, { durationMs: 65000, tokens: 900, toolUses: 7 })
  assert.equal(t.meta?.pendingBackgroundAgents, 2)
  assert.equal(t.meta?.pendingBackgroundAgentsAt, at(9))
  const peer = t.items.find((i) => i.kind === 'peer')
  assert.ok(peer && peer.kind === 'peer')
  assert.equal(peer.handback, true)
  assert.equal(peer.taskId, 'ag1')
  assert.equal(peer.report, 'Found it.')
  assert.equal(peer.from, 'ag1')
})

test('runs: sync agent done with its report and totals; running without a result', () => {
  const t = parse([
    agentCall('a', 'tu1', { subagent_type: 'Plan', description: 'plan it', prompt: 'P' }, 0),
    result('b', 'tu1', 'The plan.\n\nagentId: ag1 (for resuming this agent)\n<usage>total_tokens: 5\ntool_uses: 2</usage>', { status: 'completed', agentId: 'ag1', totalDurationMs: 65000, totalToolUseCount: 7 }, 65),
    agentCall('c', 'tu2', { subagent_type: 'Explore', description: 'look' }, 70),
  ])
  const runs = deriveRuns(t.items, null, t.meta)
  const plan = runs.byKey.get('tu1')!
  assert.equal(plan.status, 'done')
  assert.equal(plan.report, 'The plan.')
  assert.equal(plan.toolCount, 7)
  assert.equal(runElapsed(plan, Date.parse(at(1000))), 65000)
  const look = runs.byKey.get('tu2')!
  assert.equal(look.status, 'running')
  assert.equal(runs.runningAgents, 1)
  assert.equal(runs.foreground, true, 'a sync agent without its result runs in the foreground')
  assert.equal(runElapsed(look, Date.parse(at(100))), 30000)
})

test('runs: a background agent stays running until its notification; hand-back is its report, both link back', () => {
  const lines = [
    agentCall('a', 'tu1', { subagent_type: 'Explore', description: 'map code' }, 0),
    result('b', 'tu1', 'Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'ag1' }, 1),
  ]
  let runs = deriveRuns(parse(lines).items, null)
  let r = runs.byKey.get('tu1')!
  assert.equal(r.status, 'running')
  assert.equal(r.background, true)
  assert.equal(r.report, undefined, 'the launch ack is not the report')
  assert.equal(runs.foreground, false)

  lines.push(handback('h', 'ag1', '**Findings**\n- one', 60))
  lines.push(notification('n', 'ag1', 'tu1', 'completed', 61, '<result>This agent\'s report was delivered to you as a message from "ag1".</result><usage><subagent_tokens>274462</subagent_tokens><tool_uses>19</tool_uses><duration_ms>67197</duration_ms></usage>'))
  const t = parse(lines)
  runs = deriveRuns(t.items, null)
  r = runs.byKey.get('tu1')!
  assert.equal(r.status, 'done')
  assert.equal(r.report, '**Findings**\n- one')
  assert.equal(r.toolCount, 19)
  assert.equal(runElapsed(r, 0), 67197)
  const peer = t.items.find((i) => i.kind === 'peer')!
  const task = t.items.find((i) => i.kind === 'task')!
  assert.equal(runs.linked.get(peer.id), 'tu1')
  assert.equal(runs.linked.get(task.id), 'tu1')
  assert.equal(r.handbackId, peer.id)
  assert.equal(runs.runningAgents, 0)
})

test('runs: notification statuses, no notification but a finished thread / no pending background agents', () => {
  assert.equal(notificationStatus('completed'), 'done')
  assert.equal(notificationStatus('killed'), 'stopped')
  assert.equal(notificationStatus('failed'), 'error')
  const base = [agentCall('a', 'tu1', { subagent_type: 'Explore' }, 0), result('b', 'tu1', 'launched', { isAsync: true, agentId: 'ag1' }, 1)]
  const killed = deriveRuns(parse([...base, notification('n', 'ag1', 'tu1', 'killed', 30)]).items, null).byKey.get('tu1')!
  assert.equal(killed.status, 'stopped')
  const thread: SubagentThreadData = { items: [], running: false, agentId: 'ag1' }
  assert.equal(deriveRuns(parse(base).items, new Map([['tu1', thread]])).byKey.get('tu1')!.status, 'done')
  const t = parse([...base, L({ type: 'system', subtype: 'turn_duration', pendingBackgroundAgentCount: 0, timestamp: at(50) })])
  assert.equal(deriveRuns(t.items, null, t.meta).byKey.get('tu1')!.status, 'done')
  const err = deriveRuns(parse([agentCall('a', 'tu9', {}), result('b', 'tu9', '[Request interrupted by user for tool use]', null, 2, true)]).items, null).byKey.get('tu9')!
  assert.equal(err.status, 'stopped')
})

test('runs: thread activity, nested agents with depth and path, background shells', () => {
  const sub = emptyTranscript({ sidechain: true })
  applyChunk(
    sub,
    [
      L({ type: 'user', isSidechain: true, uuid: 's1', timestamp: at(1), message: { content: 'go' } }),
      L({ type: 'assistant', isSidechain: true, uuid: 's2', timestamp: at(2), message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/a.ts' } }] } }),
      L({ type: 'assistant', isSidechain: true, uuid: 's3', timestamp: at(3), message: { content: [{ type: 'tool_use', id: 'tuN', name: 'Agent', input: { subagent_type: 'Explore', description: 'deeper' } }] } }),
    ].join('\n'),
  )
  const threads = new Map<string, SubagentThreadData>([
    ['tu1', { items: sub.items, running: true, agentId: 'ag1', name: 'mapper', spawnDepth: 1 }],
    ['tuN', { items: [], running: true, agentId: 'ag2', spawnDepth: 2, parentAgentId: 'ag1' }],
  ])
  const t = parse([
    agentCall('a', 'tu1', { subagent_type: 'general-purpose', description: 'map' }, 0),
    L({ type: 'assistant', uuid: 'c', timestamp: at(5), message: { content: [{ type: 'tool_use', id: 'tuB', name: 'Bash', input: { command: 'npm test', description: 'Run tests' } }] } }),
    result('d', 'tuB', '', { backgroundTaskId: 'bq1' }, 6),
    notification('n', 'bq1', 'tuB', 'completed', 40),
    L({ type: 'assistant', uuid: 'e', timestamp: at(41), message: { content: [{ type: 'tool_use', id: 'tuC', name: 'Bash', input: { command: 'sleep 100', run_in_background: true } }] } }),
    result('f', 'tuC', '', { backgroundTaskId: 'bq2' }, 42),
  ])
  const runs = deriveRuns(t.items, threads, t.meta)
  const top = runs.byKey.get('tu1')!
  assert.equal(top.name, 'mapper')
  assert.equal(top.toolCount, 2)
  assert.equal(top.lastTool, 'Agent deeper')
  assert.deepEqual(top.children, ['tuN'])
  const nested = runs.byKey.get('tuN')!
  assert.equal(nested.depth, 2)
  assert.equal(nested.parentKey, 'tu1')
  assert.deepEqual(runs.order, ['tu1', 'tuN'])
  assert.deepEqual(runPath(runs, 'tuN'), ['tu1', 'tuN'])
  assert.equal(runs.runningAgents, 2)
  assert.deepEqual(
    runs.shells.map((s) => [s.taskId, s.label, s.status]),
    [
      ['bq1', 'Run tests', 'done'],
      ['bq2', 'sleep 100', 'running'],
    ],
  )
  assert.equal(runs.runningShells, 1)
})

test('rows: agents launched together form one group; group summary', () => {
  const t = parse([
    L({ type: 'assistant', uuid: 'm1', message: { content: [{ type: 'text', text: 'Spawning' }] } }),
    agentCall('a1', 'tu1', { subagent_type: 'Explore' }),
    L({ type: 'assistant', uuid: 'th', message: { content: [{ type: 'thinking', thinking: 'hmm' }] } }),
    agentCall('a2', 'tu2', { subagent_type: 'Explore' }),
    agentCall('a3', 'tu3', { subagent_type: 'Plan' }),
    L({ type: 'assistant', uuid: 'm2', message: { content: [{ type: 'text', text: 'Waiting' }] } }),
    agentCall('a4', 'tu4', { subagent_type: 'Explore' }),
  ])
  const rows = groupItems(t.items)
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['item', 'agents', 'item', 'item'],
  )
  const g = rows[1]
  assert.ok(g.kind === 'agents')
  assert.deepEqual(
    g.tools.map((x) => x.toolUseId),
    ['tu1', 'tu2', 'tu3'],
  )
  const runs = deriveRuns(t.items, null)
  const list = ['tu1', 'tu2', 'tu3'].map((k) => runs.byKey.get(k)!)
  list[0] = { ...list[0], status: 'done', endedAt: Date.parse(at(30)) }
  const s = groupSummary(list, Date.parse(at(65)))
  assert.equal(s.label, '3 agents · 2 running')
  assert.equal(s.running, 2)
  assert.equal(formatElapsed(s.elapsedMs), '1m 05s')
})

test('formatting: elapsed, report cleanup, hand-back frame', () => {
  assert.equal(formatElapsed(45_400), '45s')
  assert.equal(formatElapsed(185_000), '3m 05s')
  assert.equal(formatElapsed(3_720_000), '1h 02m')
  assert.equal(formatElapsed(null), '')
  assert.equal(cleanReport('Done.\n\nagentId: a1 (for resuming)\n<usage>total_tokens: 1</usage>'), 'Done.')
  assert.equal(cleanReport('Just text'), 'Just text')
  const peer = { kind: 'peer' as const, id: 'p', at: null, from: 'a1', text: '[Subagent hand-back] Frame. The report follows:\n  # Title\n  - a\n    - b' }
  assert.equal(handbackReport(peer), '# Title\n- a\n  - b')
})

/** The Claude Code screen around its prompt box, with the agent panel below. */
function screen(o: { prompt?: string; rows: string[]; sel?: number }): string {
  const rule = '─'.repeat(40)
  const panel = o.rows.map((r, i) => `${i === o.sel ? '❯ ' : '  '}${r}`)
  return ['● Working on it…', '', rule, `❯ ${o.prompt ?? ''}`, rule, ...panel, '  ? for shortcuts'].join('\r\n')
}

test('panel: reads the footer below the prompt box, the selection and the viewed agent', () => {
  const lines = screen({ rows: ['◯ main', '◯ ac-composer   Agent Chat: composer   2m', '◯ Explore       Find imports   12s'], sel: 1 }).split('\r\n')
  const p = readPanel(lines)
  assert.equal(p.rows.length, 4)
  assert.ok(p.selected?.includes('ac-composer'))
  assert.equal(p.viewing, null)
  assert.equal(readPanel(screen({ prompt: 'Message @ac-composer…', rows: ['◯ main'] }).split('\r\n')).viewing, 'ac-composer')
  assert.equal(readPanel(screen({ rows: ['◯ main'] }).split('\r\n')).selected, null, 'the prompt line is not a selected row')

  assert.equal(rowMatch('❯ ◯ main', { main: true }), 3)
  assert.equal(rowMatch('❯ ◯ ac-composer  x', { name: 'ac-composer' }), 3)
  assert.equal(rowMatch('❯ ◯ Explore   Find React imports in agent-chat  12s', { agentType: 'Explore', description: 'Find React imports in agent-chat' }), 2)
  assert.equal(rowMatch('❯ ◯ Explore   reading files', { agentType: 'Explore', description: 'Something else' }), 1)
  assert.equal(rowMatch('❯ ◯ Plan   reading files', { agentType: 'Explore' }), 0)
})

/**
 * A fake Claude Code: ↓ from the prompt selects the first panel row, ↓/↑ move, Enter opens the
 * selected agent (its name in the placeholder) or main, x stops it, Esc clears the selection.
 */
function fakeCli(rows: string[], names: (string | null)[]) {
  let sel = -1
  let viewing: string | null = null
  const writes: string[] = []
  const stopped: number[] = []
  const io: PanelIO = {
    write: async (d) => {
      writes.push(d)
      if (d === KEY.down) sel = Math.min(rows.length - 1, sel + 1)
      else if (d === KEY.up) sel = sel - 1
      else if (d === KEY.esc) sel = -1
      else if (d === KEY.enter && sel >= 0) {
        viewing = names[sel]
        sel = -1
      } else if (d === KEY.stop && sel >= 0) stopped.push(sel)
    },
    screen: async () => screen({ prompt: viewing ? `Message @${viewing}…` : '', rows, sel }),
    settle: async () => undefined,
  }
  return { io, writes, stopped, get viewing() { return viewing } }
}

test('panel driver: open an agent by name, by description, back to main; stop; give up cleanly', async () => {
  const rows = ['◯ main', '◯ ac-composer   Agent Chat: composer   2m', '◯ Explore   Find React imports in agent-chat   12s', '◯ Explore   Map the code   3s']
  const names = [null, 'ac-composer', 'Explore', 'Explore#2']
  let cli = fakeCli(rows, names)
  assert.deepEqual(await openAgent(cli.io, { name: 'ac-composer' }), { ok: true, viewing: 'ac-composer' })
  assert.deepEqual(cli.writes, [KEY.down, KEY.down, KEY.enter])
  assert.deepEqual(await openMain(cli.io), { ok: true, viewing: null })
  assert.equal(cli.viewing, null)

  cli = fakeCli(rows, names)
  assert.equal((await openAgent(cli.io, { agentType: 'Explore', description: 'Map the code' })).ok, true)
  assert.equal(cli.viewing, 'Explore#2')
  // Type only: the n-th Explore row.
  cli = fakeCli(rows, names)
  assert.equal((await openAgent(cli.io, { agentType: 'Explore', description: 'renamed meanwhile', ordinal: 1 })).ok, true)
  assert.equal(cli.viewing, 'Explore#2')

  cli = fakeCli(rows, names)
  assert.deepEqual(await stopAgent(cli.io, { name: 'ac-composer' }), { ok: true })
  assert.deepEqual(cli.stopped, [1])

  // Not in the panel: walks to the last row, clears the selection with Esc, never presses Enter.
  cli = fakeCli(rows, names)
  const r = await selectRow(cli.io, { name: 'gone' })
  assert.equal(r.ok, false)
  assert.equal(cli.writes.filter((w) => w === KEY.enter).length, 0)
  assert.equal(cli.writes[cli.writes.length - 1], KEY.esc)

  // No panel at all (nothing running): no Esc (it would interrupt the agent).
  cli = fakeCli([], [])
  const none = await openAgent(cli.io, { name: 'x' })
  assert.equal(none.ok, false)
  assert.deepEqual(cli.writes, [KEY.down])

  // Enter did not open the agent (no placeholder): reported, not assumed.
  const stuck = fakeCli(rows, [null, null, null, null])
  const res = await openAgent(stuck.io, { name: 'ac-composer' })
  assert.equal(res.ok, false)
})

test('runs: a Codex spawn_agent call is an agent run without a thread', () => {
  const item = { kind: 'tool' as const, id: 'c1', at: T0, toolUseId: 'call_1', name: 'spawn_agent', input: { task_name: 'audit_tests', message: 'Audit the tests', model: 'gpt-6.2-sol' }, result: null }
  const runs = deriveRuns([item], null)
  const r = runs.byKey.get('call_1')!
  assert.equal(r.codex, true)
  assert.equal(r.description, 'audit tests')
  assert.equal(r.prompt, 'Audit the tests')
  assert.equal(r.status, 'running')
  assert.equal(deriveRuns([{ ...item, result: { isError: false, text: 'ok', images: [] } }], null).byKey.get('call_1')!.status, 'done')
})

test('stopped background commands and idle teammates are not running', async () => {
  const { deriveRuns } = await import('../src/subagents/model.ts')
  type Item = import('../src/transcript.ts').ChatItem
  const ok = (text: string, extra: Record<string, unknown> = {}) => ({ isError: false, text, images: [] as string[], ...extra })
  const tool = (id: string, at: string, name: string, input: Record<string, unknown>, result: ReturnType<typeof ok> | null): Item => ({ kind: 'tool', id, at, toolUseId: id, name, input, result })
  const peer = (id: string, at: string, from: string, text: string): Item => ({ kind: 'peer', id, at, from, text })
  const base: Item[] = [
    tool('b1', '2026-12-15T08:00:00Z', 'Bash', { command: 'sleep 99', run_in_background: true }, ok('started', { backgroundTaskId: 'bg1' })),
    tool('s1', '2026-12-15T08:01:00Z', 'TaskStop', { task_id: 'bg1' }, ok('{"message":"Successfully stopped task: bg1"}')),
    tool('a1', '2026-12-15T08:02:00Z', 'Agent', { name: 'lead-speed', description: 'Fix stalls', prompt: 'go' }, ok('Spawned successfully.', { agentId: 'alead-1', async: true })),
    peer('p1', '2026-12-15T08:10:00Z', 'lead-speed', 'Fixed and pushed.'),
    peer('p2', '2026-12-15T08:10:05Z', 'lead-speed', '{"type":"idle_notification","from":"lead-speed","idleReason":"available"}'),
  ]
  let runs = deriveRuns(base, null)
  assert.equal(runs.shells[0].status, 'stopped')
  assert.equal(runs.byKey.get('a1')!.status, 'done', 'idle teammate')
  assert.equal(runs.runningAgents + runs.runningShells, 0)
  // Given new work, the teammate runs again.
  runs = deriveRuns([...base, tool('m1', '2026-12-15T08:20:00Z', 'SendMessage', { to: 'lead-speed', message: 'one more thing' }, ok('{"success":true}'))], null)
  assert.equal(runs.byKey.get('a1')!.status, 'running')
})

test('model: what the agent ran on beats what it asked for; labels and the session match', async () => {
  const { modelInfo, sameModel } = await import('../src/rows/specialFormat.ts')
  const t = parse([agentCall('a', 'tu1', { model: 'sonnet' }), agentCall('b', 'tu2', {}), agentCall('c', 'tu3', {})])
  const ran: SubagentThreadData = { items: [], running: true, agentId: 'x1', model: 'claude-sonnet-5-5', requestedModel: 'sonnet' }
  const asked: SubagentThreadData = { items: [], running: true, agentId: 'x2', requestedModel: 'haiku' }
  const runs = deriveRuns(t.items, new Map([['tu1', ran], ['tu2', asked]]))
  assert.equal(runs.byKey.get('tu1')!.model, 'claude-sonnet-5-5')
  assert.equal(runs.byKey.get('tu2')!.model, 'haiku')
  assert.equal(runs.byKey.get('tu3')!.model, undefined)

  assert.deepEqual(modelInfo('claude-sonnet-5-5'), { family: 'sonnet', label: 'Sonnet 5.5' })
  assert.deepEqual(modelInfo('claude-opus-4-5-20251101'), { family: 'opus', label: 'Opus 4.5' })
  assert.deepEqual(modelInfo('claude-opus-5-5[1m]'), { family: 'opus', label: 'Opus 5.5 · 1M' })
  assert.deepEqual(modelInfo('haiku'), { family: 'haiku', label: 'Haiku' })
  assert.deepEqual(modelInfo('claude-fable-5-2'), { family: 'fable', label: 'Fable 5.2' })
  assert.equal(modelInfo('gpt-5.2-codex').family, 'other')

  assert.equal(sameModel('claude-opus-5-5', 'claude-opus-5-5'), true)
  assert.equal(sameModel('opus', 'claude-opus-5-5'), true)
  assert.equal(sameModel('claude-sonnet-5-5', 'claude-opus-5-5'), false)
  assert.equal(sameModel('claude-opus-4-5', 'claude-opus-5-5'), false)
  assert.equal(sameModel('claude-opus-5-5', undefined), false)
})
