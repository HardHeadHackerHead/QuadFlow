import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript, prependChunk, type ChatItem } from '../src/parse.ts'
import { computeTurns, fileChanges, foldable, formatDuration, turnHeadline, turnOf } from '../src/nav/turns.ts'
import { gapLabel, rowIndexByItem, timelineRows } from '../src/nav/timeline.ts'
import { countOccurrences, findMatches, firstMatchFrom, searchText, stepMatch } from '../src/nav/find.ts'
import { currentEntry, fraction, minimapEntries } from '../src/nav/minimap.ts'
import { actionsOpen, driveRewind, findOption, menuOpen, planRewind, promptProbe, rewindEntries, selection } from '../src/nav/rewind.ts'
import { formatCost, headerChips, liveStatus, renameCommand } from '../src/header/data.ts'
import { itemsMarkdown, sessionMarkdown, turnMarkdown } from '../src/nav/markdown.ts'
import { taskChange, taskModel } from '../src/cards/taskModel.ts'

const L = (o: unknown) => JSON.stringify(o)
let n = 0
const uid = (p: string) => `${p}${++n}`
const T0 = Date.parse('2026-12-01T10:00:00Z')
const at = (s: number) => new Date(T0 + s * 1000).toISOString()

/** A tiny Claude transcript builder with parent links. */
function builder() {
  let parent: string | null = null
  const lines: string[] = []
  const push = (o: Record<string, unknown>, opts: { parent?: string | null } = {}) => {
    const uuid = (o.uuid as string) ?? uid('r')
    lines.push(L({ parentUuid: opts.parent !== undefined ? opts.parent : parent, gitBranch: 'main', ...o, uuid }))
    parent = uuid
    return uuid
  }
  return {
    lines,
    prompt: (text: string, s: number, o: { parent?: string | null; uuid?: string } = {}) => push({ type: 'user', uuid: o.uuid, timestamp: at(s), message: { role: 'user', content: text } }, o),
    text: (text: string, s: number) => push({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', model: 'claude-x', content: [{ type: 'text', text }] } }),
    tool: (id: string, name: string, input: object, s: number) => push({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', model: 'claude-x', content: [{ type: 'tool_use', id, name, input }] } }),
    result: (id: string, s: number, extra: object = {}, text = 'ok') => push({ type: 'user', timestamp: at(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] }, ...extra }),
    raw: (o: Record<string, unknown>) => push(o),
    end: (ms: number, s: number) => push({ type: 'system', subtype: 'turn_duration', durationMs: ms, messageCount: 5, timestamp: at(s) }),
  }
}

const parse = (lines: string[]) => {
  const t = emptyTranscript()
  applyChunk(t, lines.join('\n'))
  return t
}

// ---- parser ----

test('turn_duration attaches to the turn prompt; mid-turn messages do not start turns', () => {
  const b = builder()
  const p = b.prompt('fix the bug', 0)
  b.tool('T1', 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b\nc' }, 5)
  b.result('T1', 6, { toolUseResult: { structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b', '+c'] }] } })
  b.raw({ type: 'attachment', timestamp: at(7), attachment: { type: 'queued_command', prompt: 'also tests', origin: { kind: 'human' } } })
  b.text('Done.', 10)
  b.end(10500, 11)
  const t = parse(b.lines)
  assert.deepEqual(t.turnEnds?.[p], { durationMs: 10500, messageCount: 5, at: at(11) })
  assert.equal(t.meta?.gitBranch, 'main')
})

test('checkpoints flag their prompt whether the snapshot comes before or after it', () => {
  const b = builder()
  b.raw({ type: 'file-history-snapshot', messageId: 'P1', snapshot: { messageId: 'P1', trackedFileBackups: {} }, isSnapshotUpdate: false })
  b.prompt('one', 0, { uuid: 'P1' })
  b.prompt('two', 10, { uuid: 'P2' })
  b.raw({ type: 'file-history-snapshot', messageId: 'P2', snapshot: { messageId: 'P2' }, isSnapshotUpdate: false })
  b.raw({ type: 'file-history-snapshot', messageId: 'P2', snapshot: { messageId: 'P2' }, isSnapshotUpdate: true })
  const t = parse(b.lines)
  const users = t.items.filter((i) => i.kind === 'user')
  assert.deepEqual(
    users.map((u) => u.kind === 'user' && u.checkpoint),
    [true, true],
  )
})

test('cost-state, pr-link and branch fill the header meta; absent records add nothing', () => {
  const b = builder()
  b.prompt('hi', 0)
  b.raw({ type: 'cost-state', totalCostUSD: 1.8432, totalLinesAdded: 312, totalLinesRemoved: 90, hasUnknownModelCost: false })
  b.raw({ type: 'pr-link', prNumber: 42, prUrl: 'https://github.com/o/r/pull/42', prRepository: 'o/r' })
  b.raw({ type: 'pr-link', prNumber: 43, prUrl: 'javascript:alert(1)' })
  const t = parse(b.lines)
  assert.equal(t.meta?.costUSD, 1.8432)
  assert.equal(t.meta?.linesAdded, 312)
  assert.deepEqual(t.meta?.pr, { url: 'https://github.com/o/r/pull/42', number: 42, repository: 'o/r' })
  const chips = headerChips(t.meta)
  assert.equal(chips.cost, '$1.84')
  assert.equal(chips.pr?.label, '#42')
  assert.equal(chips.branch, 'main')
  assert.deepEqual(headerChips(undefined), {})
  assert.deepEqual(headerChips({ model: 'x' }), {})
})

test('a prompt continuing from before an earlier prompt drops the rewound branch', () => {
  const b = builder()
  b.prompt('first', 0, { uuid: 'P1' })
  const a1 = b.text('answer one', 2)
  b.prompt('second (to be rewound)', 5, { uuid: 'P2' })
  b.text('answer two', 7)
  // Rewound to before P2: the new prompt's parent is the last record before it.
  b.prompt('second, edited', 20, { uuid: 'P3', parent: a1 })
  b.text('answer three', 22)
  const t = parse(b.lines)
  const texts = t.items.map((i) => (i.kind === 'user' || i.kind === 'assistant' ? i.text : i.kind === 'notice' ? `[${i.text}]` : i.kind))
  assert.deepEqual(texts, ['first', 'answer one', '[Rewound — the conversation continues from here]', 'second, edited', 'answer three'])
})

test('parallel tool results (parents not the last record) are not rewinds', () => {
  const b = builder()
  b.prompt('go', 0)
  const call = b.tool('T1', 'Read', { file_path: '/a' }, 1)
  b.tool('T2', 'Read', { file_path: '/b' }, 1)
  b.result('T1', 2, {})
  b.lines.push(L({ type: 'user', uuid: 'R2', parentUuid: call, timestamp: at(2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'T2', content: 'b' }] } }))
  b.text('done', 3)
  const t = parse(b.lines)
  assert.equal(t.items.filter((i) => i.kind === 'tool').length, 2)
  assert.ok(!t.items.some((i) => i.kind === 'notice'))
})

test('turn ends survive "load earlier"', () => {
  const b = builder()
  const p = b.prompt('old', 0)
  b.text('x', 1)
  b.end(1000, 2)
  const older = b.lines.splice(0)
  const q = b.prompt('new', 10)
  b.text('y', 11)
  b.end(2000, 12)
  const t = parse(b.lines)
  const merged = prependChunk(t, older.join('\n'))
  assert.equal(merged.turnEnds?.[p].durationMs, 1000)
  assert.equal(merged.turnEnds?.[q].durationMs, 2000)
})

test('task tool results carry the task', () => {
  const b = builder()
  b.prompt('plan', 0)
  b.tool('C1', 'TaskCreate', { subject: 'Write tests', description: 'd', activeForm: 'Writing tests' }, 1)
  b.result('C1', 2, { toolUseResult: { task: { id: '1', subject: 'Write tests' } } }, 'Task #1 created successfully: Write tests')
  b.tool('L1', 'TaskList', {}, 3)
  b.result('L1', 4, { toolUseResult: { tasks: [{ id: '1', subject: 'Write tests', status: 'in_progress', blockedBy: [] }] } })
  const t = parse(b.lines)
  const [create, list] = t.items.filter((i) => i.kind === 'tool')
  assert.ok(create.kind === 'tool' && create.result?.task?.id === '1')
  assert.ok(list.kind === 'tool' && list.result?.tasks?.[0].status === 'in_progress')
})

// ---- turns ----

function sample(): { items: ChatItem[]; ends: Record<string, { durationMs: number; at: string | null }> } {
  const b = builder()
  b.prompt('first', 0, { uuid: 'P1' })
  b.text('Let me look.', 1)
  b.tool('T1', 'Read', { file_path: '/p/a.ts' }, 2)
  b.result('T1', 3)
  b.tool('T2', 'Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' }, 4)
  b.result('T2', 5, { toolUseResult: { structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['-x', '+y', '+z'] }] } })
  b.tool('T3', 'Write', { file_path: '/p/new.ts', content: 'a\nb' }, 6)
  b.result('T3', 7, { toolUseResult: { type: 'create', content: 'a\nb', structuredPatch: [] } })
  b.text('All done.', 8)
  b.end(133_000, 9)
  b.prompt('just answer', 3600 * 2, { uuid: 'P2' })
  b.text('Sure.', 3600 * 2 + 4)
  b.end(4000, 3600 * 2 + 5)
  b.prompt('stop me', 3600 * 2 + 10, { uuid: 'P3' })
  b.tool('T4', 'Bash', { command: 'sleep 100' }, 3600 * 2 + 11)
  b.raw({ type: 'user', timestamp: at(3600 * 2 + 22), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
  const t = parse(b.lines)
  return { items: t.items, ends: t.turnEnds ?? {} }
}

test('turns: duration, files with +/−, steps, answer start, interrupted', () => {
  const { items, ends } = sample()
  const turns = computeTurns(items, ends, { now: T0 + 3 * 3600_000 })
  assert.equal(turns.length, 3)
  const [a, b, c] = turns
  assert.equal(a.durationMs, 133_000)
  assert.equal(a.steps, 3)
  assert.equal(a.files.length, 2)
  assert.deepEqual(
    a.files.map((f) => [f.path, f.added, f.removed, f.created]),
    [
      ['/p/a.ts', 2, 1, false],
      ['/p/new.ts', 2, 0, true],
    ],
  )
  assert.equal(turnHeadline(a), 'Worked for 2m 13s')
  assert.equal(items[a.answer].kind, 'assistant')
  assert.ok(foldable(items, a))
  assert.ok(!foldable(items, b))
  assert.equal(c.state, 'interrupted')
  assert.equal(turnHeadline(c), 'You stopped after 12s')
  assert.equal(turnOf(turns, a.start + 2), 0)
  assert.equal(turnOf(turns, c.end - 1), 2)
})

test('turns: a running last turn, and a stalled one', () => {
  const b = builder()
  b.prompt('go', 0)
  b.tool('T1', 'Bash', { command: 'npm test' }, 2)
  const t = parse(b.lines)
  assert.equal(computeTurns(t.items, t.turnEnds, { now: T0 + 30_000 })[0].state, 'running')
  assert.equal(turnHeadline(computeTurns(t.items, t.turnEnds, { now: T0 + 65_000, working: true })[0], T0 + 65_000), 'Working for 1m 05s')
  assert.equal(computeTurns(t.items, t.turnEnds, { now: T0 + 30_000, working: false })[0].state, 'stalled')
  assert.equal(computeTurns(t.items, t.turnEnds, { now: T0 + 3600_000 })[0].state, 'stalled')
  assert.equal(formatDuration(3_725_000), '1h 02m')
})

test('fileChanges merges per path and estimates from inputs without a patch', () => {
  const items: ChatItem[] = [
    { kind: 'tool', id: 'a', at: null, toolUseId: 'a', name: 'Edit', input: { file_path: 'C:\\p\\x.ts', old_string: 'a\nb', new_string: 'c' }, result: null },
    { kind: 'tool', id: 'b', at: null, toolUseId: 'b', name: 'MultiEdit', input: { file_path: 'c:/p/x.ts', edits: [{ old_string: 'q', new_string: 'r\ns' }] }, result: null },
    { kind: 'tool', id: 'c', at: null, toolUseId: 'c', name: 'Edit', input: { file_path: '/y' }, result: { isError: true, text: '', images: [] } },
    { kind: 'tool', id: 'd', at: null, toolUseId: 'd', name: 'Read', input: { file_path: '/z' }, result: { isError: false, text: '', images: [] } },
  ]
  assert.deepEqual(fileChanges(items), [{ path: 'C:\\p\\x.ts', added: 3, removed: 3, created: false }])
})

// ---- timeline rows ----

test('collapsed folds hide the work but keep plans, mid-turn messages and the answer', () => {
  const { items, ends } = sample()
  const turns = computeTurns(items, ends)
  const closed = timelineRows(items, turns, { isOpen: () => false })
  assert.deepEqual(
    closed.map((r) => (r.kind === 'item' ? r.item.kind : r.kind)),
    ['user', 'fold', 'assistant', 'gap', 'user', 'assistant', 'foot', 'user', 'fold'],
  )
  const open = timelineRows(items, turns, { isOpen: () => true })
  assert.ok(open.length > closed.length)
  assert.ok(open.some((r) => r.kind === 'work'))
  // Keep a chosen item in view while collapsed.
  const keep = timelineRows(items, turns, { isOpen: () => false, keep: (it) => it.kind === 'tool' && it.name === 'Write' })
  assert.ok(keep.some((r) => r.kind === 'item' && r.item.kind === 'tool' && r.item.name === 'Write'))
  const byItem = rowIndexByItem(closed)
  assert.equal(closed[byItem.get('P2')!].kind, 'item')
  assert.equal(byItem.get('T1'), undefined)
})

test('gap labels', () => {
  const now = Date.parse('2026-12-15T12:00:00')
  assert.match(gapLabel(Date.parse('2026-12-15T09:05:00'), now), /^Today /)
  assert.match(gapLabel(Date.parse('2026-12-14T09:05:00'), now), /^Yesterday /)
  assert.match(gapLabel(Date.parse('2025-03-02T09:05:00'), now), /2025/)
})

// ---- find ----

test('find: case-insensitive occurrences across item kinds, wrap-around stepping', () => {
  const { items } = sample()
  assert.equal(countOccurrences('aAa', 'a'), 3)
  const m = findMatches(items, 'DONE')
  assert.deepEqual(
    m.map((x) => x.itemId.length > 0 && items[x.index].kind),
    ['assistant'],
  )
  const tools = findMatches(items, 'a.ts')
  assert.ok(tools.length >= 2)
  assert.ok(searchText(items.find((i) => i.kind === 'tool')!).includes('Read'))
  assert.equal(stepMatch(3, 2, 1), 0)
  assert.equal(stepMatch(3, 0, -1), 2)
  assert.equal(stepMatch(0, 0, 1), -1)
  assert.equal(stepMatch(3, -1, -1), 2)
  assert.equal(firstMatchFrom(tools, 1000), 0)
  assert.deepEqual(findMatches(items, '   '), [])
})

// ---- minimap ----

test('minimap: one entry per prompt with the start of its answer', () => {
  const { items, ends } = sample()
  const turns = computeTurns(items, ends)
  const e = minimapEntries(items, turns)
  assert.deepEqual(
    e.map((x) => [x.prompt, x.reply]),
    [
      ['first', 'All done.'],
      ['just answer', 'Sure.'],
      ['stop me', ''],
    ],
  )
  assert.equal(currentEntry([0, 100, 200], 150), 1)
  assert.equal(currentEntry([0, 100, 200], -5), -1)
  assert.equal(fraction(50, 200), 0.25)
  assert.equal(fraction(500, 200), 1)
})

// ---- rewind ----

test('rewind targeting: entries since the last compaction, probes, hints', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'old', at: null, text: 'before compaction', images: [] },
    { kind: 'notice', id: 'c', at: null, tone: 'info', text: 'Conversation compacted' },
    { kind: 'user', id: 'a', at: null, text: '  Fix   the\nlogin bug', images: [] },
    { kind: 'assistant', id: 'x', at: null, text: 'ok' },
    { kind: 'user', id: 'b', at: null, text: 'again', images: [], queued: true },
    { kind: 'user', id: 'c2', at: null, text: 'Fix the login bug please', images: [] },
  ]
  assert.deepEqual(
    rewindEntries(items).map((e) => e.id),
    ['a', 'b', 'c2'],
  )
  assert.equal(promptProbe('  Fix   the\nlogin bug'), 'Fix the')
  const plan = planRewind(items, 'a')!
  assert.equal(plan.hint, 3)
  assert.equal(plan.ambiguous, false)
  assert.equal(planRewind(items, 'old'), null)
  assert.equal(planRewind(items, 'nope'), null)
})

test('rewind screen reading: selection and options by exact label', () => {
  const screen = ['  Rewind', '  Fix the login bug', '❯ again', '  (current)']
  assert.equal(selection(screen, 'again'), 'target')
  assert.equal(selection(screen, 'Fix the'), 'other')
  assert.equal(selection(['> x'], 'x'), 'none', 'the prompt input is not a menu')
  assert.equal(selection(['no pointer'], 'x'), 'none')
  const opts = ['❯ 1. Restore code and conversation', '  2. Restore conversation', '  3. Restore code', '  4. Summarize from here', '  5. Never mind']
  assert.deepEqual(findOption(opts, 'Restore conversation'), { present: true, selected: false, digit: '2', line: 1 })
  assert.deepEqual(findOption(opts, 'Restore code'), { present: true, selected: false, digit: '3', line: 2 })
  assert.equal(findOption(opts, 'Restore code and conversation').selected, true)
  assert.equal(findOption(['  Restore conversation'], 'Restore code').present, false)
  assert.ok(actionsOpen(opts))
  assert.equal(renameCommand('  my\nnew   name '), '/rename my new name')
  assert.equal(renameCommand('   '), null)
})

/** A fake Claude Code rewind menu: the list, then the actions, then the prompt back in the input. */
function fakeCli(prompts: string[], o: { numbered?: boolean; withCode?: boolean } = {}) {
  let phase: 'prompt' | 'list' | 'actions' | 'done' = 'prompt'
  let sel = prompts.length // the "(current)" row
  const written: string[] = []
  const labels = [...(o.withCode !== false ? ['Restore code and conversation'] : []), 'Restore conversation', ...(o.withCode !== false ? ['Restore code'] : []), 'Summarize from here', 'Never mind']
  let opt = 0
  let chosen: string | null = null
  const screen = () => {
    if (phase === 'list') return ['Rewind', ...[...prompts, '(current)'].map((p, i) => `${i === sel ? '❯' : ' '} ${p}`)]
    if (phase === 'actions') return labels.map((l, i) => `${i === opt ? '❯' : ' '} ${o.numbered ? `${i + 1}. ` : ''}${l}`)
    if (phase === 'done' && chosen !== 'Restore code') return ['╭──', `│ > ${prompts[sel]}`, '╰──']
    return ['╭──', '│ > ', '╰──']
  }
  const write = async (d: string) => {
    written.push(d)
    if (phase === 'list') {
      if (d === '\x1b[A') sel = Math.max(0, sel - 1)
      else if (d === '\r') phase = 'actions'
      else if (d === '\x1b') phase = 'prompt'
    } else if (phase === 'actions') {
      if (d === '\x1b[A') opt = Math.max(0, opt - 1)
      else if (d === '\x1b[B') opt = Math.min(labels.length - 1, opt + 1)
      else if (d === '\r' || /^\d$/.test(d)) {
        chosen = /^\d$/.test(d) ? labels[Number(d) - 1] : labels[opt]
        phase = 'done'
      } else if (d === '\x1b') phase = 'list'
    }
  }
  return {
    target: { write, screen, command: async (c: string) => void (c === '/rewind' && (phase = 'list')) },
    written,
    chosen: () => chosen,
  }
}

const fast = { sleep: async () => {}, gapMs: 0, timeoutMs: 50 }

test('driveRewind: moves up until the selected row shows the message, picks the action by label', async () => {
  const items: ChatItem[] = ['one', 'two', 'three'].map((text, i) => ({ kind: 'user', id: `u${i}`, at: null, text, images: [] }))
  for (const numbered of [true, false]) {
    const cli = fakeCli(['one', 'two', 'three'], { numbered })
    const r = await driveRewind(cli.target, planRewind(items, 'u1')!, 'conversation', { ...fast, now: (() => { let t = 0; return () => (t += 10) })() })
    assert.deepEqual(r, { ok: true, mode: 'conversation', promptRestored: true, note: undefined })
    assert.equal(cli.chosen(), 'Restore conversation')
    assert.equal(cli.written.filter((w) => w === '\x1b[A').length, 2)
    assert.equal(cli.written.includes('\x1b[B'), !numbered, 'unnumbered: moves down to the action')
  }
})

test('driveRewind: no code changes there → conversation only; unknown message → closes the menu', async () => {
  const items: ChatItem[] = ['one', 'two'].map((text, i) => ({ kind: 'user', id: `u${i}`, at: null, text, images: [] }))
  const clock = () => {
    let t = 0
    return () => (t += 10)
  }
  const cli = fakeCli(['one', 'two'], { numbered: true, withCode: false })
  const r = await driveRewind(cli.target, planRewind(items, 'u0')!, 'both', { ...fast, now: clock() })
  assert.ok(r.ok && r.mode === 'conversation' && r.note)
  const cli2 = fakeCli(['something else', 'two'], { numbered: true })
  const r2 = await driveRewind(cli2.target, planRewind(items, 'u0')!, 'conversation', { ...fast, now: clock() })
  assert.equal(r2.ok, false)
  assert.equal(cli2.written[cli2.written.length - 1], '\x1b', 'closes the menu it opened')
  // The menu never opens: nothing is pressed.
  const dead = { write: async () => {}, screen: () => ['│ > '], command: async () => {} }
  const r3 = await driveRewind(dead, planRewind(items, 'u0')!, 'conversation', { ...fast, now: clock() })
  assert.equal(r3.ok, false)
  assert.ok(menuOpen(['❯ (current)'], planRewind(items, 'u0')!))
})

// ---- header, markdown, tasks ----

test('header status and cost', () => {
  assert.equal(liveStatus({ hasSignal: true, exited: false, working: true, prompt: false }), 'working')
  assert.equal(liveStatus({ hasSignal: true, exited: false, working: true, prompt: true }), 'waiting')
  assert.equal(liveStatus({ hasSignal: true, exited: true, working: false, prompt: false }), 'exited')
  assert.equal(liveStatus({ hasSignal: false, exited: false, working: false, prompt: false, pending: true }), 'unknown')
  assert.equal(formatCost(0.004), '<$0.01')
  assert.equal(formatCost(12.3), '$12.30')
})

test('markdown export: prompts quoted, tools one line each, thinking left out', () => {
  const { items, ends } = sample()
  const md = itemsMarkdown(items.slice(0, 6))
  assert.match(md, /^\*\*You:\*\*\n\n> first/)
  assert.match(md, /- `Read` \/p\/a\.ts\n- `Edit` \/p\/a\.ts/)
  const turns = computeTurns(items, ends)
  assert.match(turnMarkdown(items, turns[0]), /_Worked for 2m 13s · 2 files \+4 −1_$/)
  assert.match(sessionMarkdown(items, { title: 'T', model: 'm' }, { sessionId: 's1' }), /^# T\n\nm · session `s1`/)
})

test('task model: create, update, delete, list snapshot; compact row text', () => {
  const tool = (id: string, name: string, input: object, result: object | null = { isError: false, text: '', images: [] }): ChatItem =>
    ({ kind: 'tool', id, at: null, toolUseId: id, name, input, result }) as ChatItem
  const items: ChatItem[] = [
    tool('a', 'TaskCreate', { subject: 'One' }, { isError: false, text: 'Task #1 created successfully: One', images: [] }),
    tool('b', 'TaskCreate', { subject: 'Two' }, { isError: false, text: '', images: [], task: { id: '2', subject: 'Two' } }),
    tool('c', 'TaskUpdate', { taskId: '1', status: 'in_progress', activeForm: 'Doing one' }),
    tool('d', 'TaskCreate', { subject: 'Three' }),
    tool('e', 'TaskUpdate', { taskId: '2', status: 'deleted' }),
    tool('f', 'TodoWrite', { todos: [] }),
  ]
  const m = taskModel(items)
  assert.equal(m.latestId, 'e')
  assert.equal(m.latestTodoId, 'f')
  assert.deepEqual(
    m.after.get('e')!.map((t) => [t.id, t.subject, t.status]),
    [
      ['1', 'One', 'in_progress'],
      ['3', 'Three', 'pending'],
    ],
  )
  assert.deepEqual(taskChange(items[2] as Extract<ChatItem, { kind: 'tool' }>, m.after.get('b')), { kind: 'update', id: '1', status: 'in_progress', subject: 'One' })
  const listed = taskModel([...items, tool('g', 'TaskList', {}, { isError: false, text: '', images: [], tasks: [{ id: '1', status: 'completed' }] })])
  assert.deepEqual(
    listed.after.get('g')!.map((t) => [t.id, t.subject, t.status]),
    [['1', 'One', 'completed']],
  )
})
