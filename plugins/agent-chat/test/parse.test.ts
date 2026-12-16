import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript, prependChunk, toolSummary } from '../src/parse.ts'

const L = (o: unknown) => JSON.stringify(o)
const user = (content: unknown, extra: object = {}) => L({ type: 'user', uuid: `u${Math.random()}`, message: { role: 'user', content }, ...extra })
const asst = (content: unknown[], extra: object = {}) => L({ type: 'assistant', uuid: `a${Math.random()}`, message: { role: 'assistant', content }, ...extra })
const PNG = { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' }

test('user text, assistant markdown, thinking', () => {
  const t = emptyTranscript()
  applyChunk(t, [user('hello'), asst([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: '**hi**' }])].join('\n'))
  assert.deepEqual(t.items.map((i) => i.kind), ['user', 'thinking', 'assistant'])
  assert.equal(t.rev, 1)
})

test('tool calls get their results, including patches and images', () => {
  const t = emptyTranscript()
  applyChunk(t, asst([{ type: 'tool_use', id: 'T1', name: 'Edit', input: { file_path: 'C:/p/a.ts', old_string: 'x', new_string: 'y' } }]))
  const tool = t.items[0]
  assert.ok(tool.kind === 'tool' && tool.result === null)
  applyChunk(
    t,
    user([{ type: 'tool_result', tool_use_id: 'T1', content: [{ type: 'text', text: 'ok' }, { type: 'image', source: PNG }] }], {
      toolUseResult: { structuredPatch: [{ oldStart: 3, newStart: 3, lines: ['-x', '+y'] }] },
    }),
  )
  const done = t.items[0]
  assert.ok(done.kind === 'tool' && done.result)
  assert.equal(done.result.text, 'ok')
  assert.equal(done.result.images[0], 'data:image/png;base64,iVBORw0K')
  assert.deepEqual(done.result.patch?.[0].lines, ['-x', '+y'])
  assert.equal(t.items.length, 1, 'a tool result is not a user message')
})

test('pasted images and slash commands', () => {
  const t = emptyTranscript()
  applyChunk(
    t,
    [
      user([{ type: 'text', text: 'look' }, { type: 'image', source: PNG }]),
      user('<command-name>/model</command-name>\n<command-args>opus</command-args>'),
      user('<local-command-stdout>Set model to opus</local-command-stdout>'),
    ].join('\n'),
  )
  assert.equal(t.items.length, 2)
  const [u, c] = t.items
  assert.ok(u.kind === 'user' && u.images.length === 1 && u.text === 'look')
  assert.ok(c.kind === 'command' && c.name === '/model' && c.args === 'opus' && c.output === 'Set model to opus')
})

test('skips meta, sidechains, reminders, unknown records and bad lines', () => {
  const t = emptyTranscript()
  const changed = applyChunk(
    t,
    [
      user('note', { isMeta: true }),
      asst([{ type: 'text', text: 'sub' }], { isSidechain: true }),
      user('<system-reminder>x</system-reminder>'),
      L({ type: 'file-history-snapshot' }),
      L({ type: 'attachment', attachment: { type: 'date' } }),
      '{not json',
      '',
    ].join('\n'),
  )
  assert.equal(t.items.length, 0)
  assert.equal(changed, true) // records were recognised even though none rendered
})

test('compaction and API errors are notices', () => {
  const t = emptyTranscript()
  applyChunk(t, [L({ type: 'system', subtype: 'compact_boundary', uuid: 's1' }), asst([{ type: 'text', text: 'rate limited' }], { isApiErrorMessage: true })].join('\n'))
  assert.deepEqual(
    t.items.map((i) => (i.kind === 'notice' ? i.tone : i.kind)),
    ['info', 'error'],
  )
})

test('prepending older history links results to calls across the boundary', () => {
  const newer = emptyTranscript()
  applyChunk(newer, [user([{ type: 'tool_result', tool_use_id: 'T9', content: 'done' }]), asst([{ type: 'text', text: 'after' }])].join('\n'))
  assert.equal(newer.items.length, 1)
  const merged = prependChunk(newer, [user('start'), asst([{ type: 'tool_use', id: 'T9', name: 'Bash', input: { command: 'ls' } }])].join('\n'))
  assert.deepEqual(merged.items.map((i) => i.kind), ['user', 'tool', 'assistant'])
  const tool = merged.items[1]
  assert.ok(tool.kind === 'tool' && tool.result?.text === 'done')
  assert.equal(merged.tools.get('T9'), 1)
})

test('tool summaries', () => {
  assert.equal(toolSummary('Read', { file_path: 'C:\\p\\src\\a.ts' }, 'C:\\p'), 'src/a.ts')
  assert.equal(toolSummary('Bash', { command: 'ls -la', description: 'List files' }), 'List files')
  assert.equal(toolSummary('Grep', { pattern: 'foo', path: '/r/src' }, '/r'), 'foo in src')
})

test('slash commands as system local_command records (newer Claude Code)', () => {
  const t = emptyTranscript()
  applyChunk(
    t,
    [
      L({ type: 'system', subtype: 'local_command', uuid: 's1', content: '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>' }),
      L({ type: 'system', subtype: 'local_command', uuid: 's2', content: '<local-command-stdout>Set model to opus</local-command-stdout>', commandRun: { command: 'model', args: 'opus' } }),
      L({ type: 'system', subtype: 'informational', uuid: 's3', content: 'x' }),
    ].join('\n'),
  )
  assert.equal(t.items.length, 1)
  const c = t.items[0]
  assert.ok(c.kind === 'command' && c.name === '/model' && c.args === 'opus' && c.output === 'Set model to opus')
})

test('a background task finished mid-turn: its notification as a queued command ends the task', async () => {
  const { emptyTranscript, applyChunk } = await import('../src/parse.ts')
  const { chatProvider } = await import('../src/providers/index.ts')
  const { deriveRuns } = await import('../src/subagents/model.ts')
  const t = emptyTranscript()
  const lines = [
    { type: 'assistant', uuid: 'a1', timestamp: '2026-12-15T08:00:00Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'sleep 5', description: 'Wait', run_in_background: true } }] } },
    { type: 'user', uuid: 'u1', timestamp: '2026-12-15T08:00:01Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Command running in background with ID: bg1.' }] }, toolUseResult: { backgroundTaskId: 'bg1' } },
    { type: 'attachment', uuid: 'q1', timestamp: '2026-12-15T08:00:06Z', attachment: { type: 'queued_command', prompt: '<task-notification>\n<task-id>bg1</task-id>\n<tool-use-id>tu1</tool-use-id>\n<status>completed</status>\n<summary>Background command "Wait" completed (exit code 0)</summary>\n</task-notification>' } },
  ]
  applyChunk(t, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', chatProvider('claude-code')!)
  const runs = deriveRuns(t.items, null, t.meta)
  assert.equal(runs.shells.length, 1)
  assert.equal(runs.shells[0].status, 'done')
  assert.equal(runs.runningShells, 0)
})

test('a teammate (agent teams) keeps running after its spawn returns', async () => {
  const { emptyTranscript, applyChunk } = await import('../src/parse.ts')
  const { chatProvider } = await import('../src/providers/index.ts')
  const { deriveRuns } = await import('../src/subagents/model.ts')
  const t = emptyTranscript()
  const lines = [
    { type: 'assistant', uuid: 'a1', timestamp: '2026-12-15T08:00:00Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Agent', input: { name: 'web-perf', description: 'Make it fast', prompt: 'go' } }] } },
    { type: 'user', uuid: 'u1', timestamp: '2026-12-15T08:00:01Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'Spawned successfully.' }] }] }, toolUseResult: { status: 'teammate_spawned', agentId: 'aweb-perf-1', name: 'web-perf', team_name: 'session-x' } },
  ]
  applyChunk(t, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', chatProvider('claude-code')!)
  const runs = deriveRuns(t.items, null, t.meta)
  const run = runs.byKey.get('tu1')!
  assert.equal(run.status, 'running')
  assert.equal(run.background, true)
  assert.equal(runs.runningAgents, 1)
})

test('a compaction summary folds into the "Conversation compacted" notice', async () => {
  const { emptyTranscript, applyChunk } = await import('../src/parse.ts')
  const { chatProvider } = await import('../src/providers/index.ts')
  const t = emptyTranscript()
  const lines = [
    { type: 'system', subtype: 'compact_boundary', uuid: 's1', timestamp: '2026-12-15T08:00:00Z' },
    { type: 'user', uuid: 'u1', isCompactSummary: true, timestamp: '2026-12-15T08:00:01Z', message: { role: 'user', content: 'This session is being continued.\n\n## Summary\n- item' } },
  ]
  applyChunk(t, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', chatProvider('claude-code')!)
  assert.equal(t.items.length, 1)
  const n = t.items[0]
  assert.equal(n.kind, 'notice')
  if (n.kind !== 'notice') return
  assert.equal(n.text, 'Conversation compacted')
  assert.equal(n.detailMarkdown, true)
  assert.match(n.detail ?? '', /## Summary/)
  assert.equal(t.items.some((it) => it.kind === 'user'), false)
})

test('/model output switches the session model at once (the pill follows before the next reply)', () => {
  const t = emptyTranscript()
  applyChunk(
    t,
    [
      asst([{ type: 'text', text: 'hi' }], { message: { role: 'assistant', model: 'claude-fable-5-2', content: [{ type: 'text', text: 'hi' }] } }),
      user('<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>sonnet</command-args>'),
      user('<local-command-stdout>Set model to `Sonnet 5.5` and saved as your default for new sessions</local-command-stdout>'),
    ].join('\n'),
  )
  assert.equal(t.meta?.model, 'claude-sonnet-5-5')
  // Another command's output with the same words does not switch it.
  applyChunk(t, [user('<command-name>/status</command-name>'), user('<local-command-stdout>Set model to `Opus 5.5`</local-command-stdout>')].join('\n'))
  assert.equal(t.meta?.model, 'claude-sonnet-5-5')
})

test('model from /model output: known names to ids, 1M, other names as written', async () => {
  const { modelFromSetOutput } = await import('../src/providers/claude.ts')
  assert.equal(modelFromSetOutput('Set model to `Sonnet 5.5` and saved as your default for new sessions'), 'claude-sonnet-5-5')
  assert.equal(modelFromSetOutput('Set model to `Opus 5.5 (1M context)`'), 'claude-opus-5-5[1m]')
  assert.equal(modelFromSetOutput('Set model to Haiku 5.5'), 'claude-haiku-5-5')
  assert.equal(modelFromSetOutput('Set model to opus'), 'opus')
  assert.equal(modelFromSetOutput('Kept model as `Opus 5.5`'), 'claude-opus-5-5')
  assert.equal(modelFromSetOutput('Model not found: x'), null)
})

test('"No, go back": /model keeps the model and marks the switch answered', () => {
  const t = emptyTranscript()
  applyChunk(t, asst([{ type: 'text', text: 'hi' }], { message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'hi' }] } }))
  assert.equal(t.meta?.modelCommand, undefined)
  applyChunk(
    t,
    [
      L({ type: 'system', subtype: 'local_command', uuid: 's1', content: '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>claude-fable-5-1</command-args>' }),
      L({ type: 'system', subtype: 'local_command', uuid: 's2', content: '<local-command-stdout>Kept model as `Opus 5.5`</local-command-stdout>' }),
    ].join('\n'),
  )
  assert.equal(t.meta?.model, 'claude-opus-5-5')
  assert.ok(t.meta?.modelCommand, 'a /model result was seen')
})
