import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript, prependChunk, type ChatItem } from '../src/parse.ts'
import { codexProvider, commandOf, outputResult, parseApplyPatch } from '../src/providers/codex.ts'

// Synthetic rollout lines in the shapes Codex writes (structure only, made-up content).
let ord = 0
const L = (type: string, payload: unknown) => JSON.stringify({ timestamp: '2026-12-13T10:00:00.000Z', ordinal: ord++, type, payload })
const ev = (payload: object) => L('event_msg', payload)
const ri = (payload: object) => L('response_item', payload)
const item = (it: object) => ev({ type: 'item_completed', thread_id: 't', turn_id: 'u', item: it })
const PNG = 'data:image/png;base64,iVBORw0K'

const tool = (i: ChatItem | undefined) => {
  assert.ok(i && i.kind === 'tool', `expected a tool, got ${i?.kind}`)
  return i
}
const parse = (lines: string[]) => {
  const t = emptyTranscript()
  applyChunk(t, lines.join('\n'), codexProvider)
  return t
}

test('items mode: messages, reasoning, commands, file changes, image view', () => {
  const t = parse([
    L('session_meta', { id: 'x', cwd: '/p' }),
    ri({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }),
    ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] }),
    item({ type: 'UserMessage', id: 'um1', content: [{ type: 'text', text: 'fix the bug', text_elements: [] }] }),
    ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix the bug' }] }),
    ri({ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'zzz' }),
    item({ type: 'Reasoning', id: 'rs_1', summary_text: ['Looking at the code'], raw_content: [] }),
    item({ type: 'Reasoning', id: 'rs_2', summary_text: [], raw_content: [] }),
    ri({ type: 'custom_tool_call', id: 'ctc', status: 'completed', call_id: 'call_1', name: 'exec', input: 'text(await tools.exec(...))' }),
    item({ type: 'CommandExecution', id: 'c1', command: ['bash', '-lc', 'ls -la'], cwd: '/p', status: 'completed', aggregated_output: 'a\nb', exit_code: 0 }),
    item({ type: 'CommandExecution', id: 'c2', command: ['powershell.exe', '-NoProfile', '-Command', 'Get-ChildItem'], cwd: '/p', status: 'completed', aggregated_output: 'boom', exit_code: 1 }),
    ri({ type: 'custom_tool_call_output', call_id: 'call_1', output: [{ type: 'input_text', text: 'done' }] }),
    item({
      type: 'FileChange',
      id: 'f1',
      status: 'completed',
      stdout: '',
      stderr: '',
      changes: {
        '/p/new.txt': { type: 'add', content: 'one\ntwo\n' },
        '/p/a.ts': { type: 'update', unified_diff: '@@ -3,2 +3,2 @@\n ctx\n-old\n+new\n', move_path: null },
      },
    }),
    item({ type: 'ImageView', id: 'iv', path: '/p/shot.png' }),
    item({ type: 'AgentMessage', id: 'msg_1', content: [{ type: 'Text', text: 'Fixed **it**.' }], phase: 'final_answer' }),
    ri({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Fixed **it**.' }] }),
    ev({ type: 'token_count', info: null }),
    ev({ type: 'task_complete', last_agent_message: 'Fixed' }),
  ])
  assert.deepEqual(
    t.items.map((i) => (i.kind === 'tool' ? `tool:${i.name}` : i.kind)),
    ['user', 'thinking', 'tool:Bash', 'tool:PowerShell', 'tool:Write', 'tool:Edit', 'tool:ViewImage', 'assistant'],
  )
  const [u, th] = t.items
  assert.ok(u.kind === 'user' && u.text === 'fix the bug')
  assert.ok(th.kind === 'thinking' && th.text === 'Looking at the code')
  const bash = tool(t.items[2])
  assert.equal(bash.input.command, 'ls -la')
  assert.deepEqual(bash.result, { isError: false, text: 'a\nb', images: [] })
  const ps = tool(t.items[3])
  assert.equal(ps.input.command, 'Get-ChildItem')
  assert.equal(ps.result?.isError, true)
  const write = tool(t.items[4])
  assert.equal(write.input.file_path, '/p/new.txt')
  assert.deepEqual(write.result?.patch, [{ oldStart: 0, newStart: 1, lines: ['+one', '+two'] }])
  const edit = tool(t.items[5])
  assert.deepEqual(edit.result?.patch, [{ oldStart: 3, newStart: 3, lines: [' ctx', '-old', '+new'] }])
  assert.equal(new Set(t.items.map((i) => i.id)).size, t.items.length, 'unique ids')
  const a = t.items[7]
  assert.ok(a.kind === 'assistant' && a.text === 'Fixed **it**.')
})

test('legacy mode: event messages, shell and apply_patch calls with outputs', () => {
  const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n ctx\n-old\n+new\n*** Add File: b.txt\n+hello\n*** End Patch'
  const t = parse([
    ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }),
    ev({ type: 'user_message', message: 'hi', images: [PNG, 'https://example.com/x.png'] }),
    ev({ type: 'agent_reasoning', text: 'thinking about it' }),
    ri({ type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'cat x'], workdir: '/p' }), call_id: 'c1' }),
    ri({ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'x content', metadata: { exit_code: 0 } }) }),
    ri({ type: 'custom_tool_call', name: 'apply_patch', input: patch, call_id: 'c2', status: 'completed' }),
    ri({ type: 'custom_tool_call_output', call_id: 'c2', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nSuccess.' }),
    ri({ type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'a', status: 'completed' }, { step: 'b', status: 'in_progress' }] }), call_id: 'c3' }),
    ri({ type: 'function_call_output', call_id: 'c3', output: 'Plan updated' }),
    ri({ type: 'local_shell_call', call_id: 'c4', status: 'completed', action: { type: 'exec', command: ['bash', '-lc', 'false'], working_directory: '/p' } }),
    ri({ type: 'function_call_output', call_id: 'c4', output: 'Exit code: 1\nWall time: 0 seconds\nOutput:\n' }),
    ev({ type: 'agent_message', message: 'All done' }),
    ri({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'All done' }] }),
  ])
  assert.deepEqual(
    t.items.map((i) => (i.kind === 'tool' ? `tool:${i.name}` : i.kind)),
    ['user', 'thinking', 'tool:Bash', 'tool:Edit', 'tool:Write', 'tool:TodoWrite', 'tool:Bash', 'assistant'],
  )
  const u = t.items[0]
  assert.ok(u.kind === 'user' && u.images.length === 1 && u.images[0] === PNG, 'only data URLs are kept')
  const shell = tool(t.items[2])
  assert.equal(shell.input.command, 'cat x')
  assert.equal(shell.input.cwd, '/p')
  assert.equal(shell.result?.text, 'x content')
  const edit = tool(t.items[3])
  assert.equal(edit.input.file_path, 'src/a.ts')
  assert.deepEqual(edit.result?.patch, [{ oldStart: 0, newStart: 0, lines: [' ctx', '-old', '+new'] }])
  assert.equal(edit.result?.text, 'Success.')
  const write = tool(t.items[4])
  assert.deepEqual(write.result?.patch?.[0].lines, ['+hello'])
  const todo = tool(t.items[5])
  assert.deepEqual(todo.input.todos, [
    { content: 'a', activeForm: 'a', status: 'completed' },
    { content: 'b', activeForm: 'b', status: 'in_progress' },
  ])
  assert.equal(tool(t.items[6]).result?.isError, true)
})

test('switching to items mode drops what the legacy streams produced', () => {
  const t = emptyTranscript()
  applyChunk(t, ri({ type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'ls' }), call_id: 'k1' }), codexProvider)
  assert.equal(t.items.length, 1)
  applyChunk(t, item({ type: 'CommandExecution', id: 'k1x', command: 'ls', status: 'completed', aggregated_output: '', exit_code: 0 }), codexProvider)
  assert.equal(t.items.length, 1)
  assert.equal(tool(t.items[0]).toolUseId, 'k1x')
  assert.equal(t.tools.get('k1x'), 0)
  assert.equal(t.tools.has('k1'), false)
  // Later legacy records are ignored.
  applyChunk(t, [ev({ type: 'agent_message', message: 'dup' }), ri({ type: 'function_call', name: 'shell', arguments: '{}', call_id: 'k2' })].join('\n'), codexProvider)
  assert.equal(t.items.length, 1)
})

test('notices: errors, aborted turns, compaction (once)', () => {
  const t = parse([
    ev({ type: 'error', message: 'stream disconnected' }),
    ev({ type: 'task_complete', last_agent_message: null, error: { message: 'usage limit reached' } }),
    ev({ type: 'turn_aborted', reason: 'interrupted' }),
    L('compacted', { message: '', replacement_history: [] }),
    item({ type: 'ContextCompaction', id: 'cc' }),
  ])
  assert.deepEqual(
    t.items.map((i) => (i.kind === 'notice' ? `${i.tone}:${i.text}` : i.kind)),
    ['error:stream disconnected', 'error:usage limit reached', 'info:Interrupted', 'info:Conversation compacted'],
  )
})

test('load earlier keeps items mode and links results across the boundary', () => {
  const newer = emptyTranscript()
  applyChunk(newer, [item({ type: 'AgentMessage', id: 'm2', content: [{ type: 'Text', text: 'later' }] })].join('\n'), codexProvider)
  const merged = prependChunk(
    newer,
    [ri({ type: 'function_call', name: 'shell', arguments: '{"command":["ls"]}', call_id: 'z' }), ev({ type: 'agent_message', message: 'legacy dup' }), item({ type: 'UserMessage', id: 'm1', content: [{ type: 'text', text: 'earlier' }] })].join('\n'),
    codexProvider,
  )
  assert.deepEqual(merged.items.map((i) => i.kind), ['user', 'assistant'])

  const legacyNewer = emptyTranscript()
  applyChunk(legacyNewer, ri({ type: 'function_call_output', call_id: 'q', output: 'ok' }), codexProvider)
  const m2 = prependChunk(legacyNewer, ri({ type: 'function_call', name: 'shell', arguments: '{"command":["ls"]}', call_id: 'q' }), codexProvider)
  assert.equal(tool(m2.items[0]).result?.text, 'ok')
})

test('helpers: commandOf, outputResult, parseApplyPatch', () => {
  assert.deepEqual(commandOf(['bash', '-lc', 'echo hi']), { command: 'echo hi', powershell: false })
  assert.deepEqual(commandOf(['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command', 'dir']), { command: 'dir', powershell: true })
  assert.deepEqual(commandOf(['cmd', '/c', 'dir', '/b']), { command: 'dir /b', powershell: false })
  assert.deepEqual(commandOf(['git', 'commit', '-m', 'a b']), { command: 'git commit -m "a b"', powershell: false })
  assert.deepEqual(outputResult([{ type: 'input_text', text: 'x' }, { type: 'input_image', image_url: PNG }]), { isError: false, text: 'x', images: [PNG] })
  assert.equal(outputResult('Exit code: 2\nWall time: 1s\nOutput:\nerr').isError, true)
  assert.equal(outputResult('plain').text, 'plain')
  const files = parseApplyPatch('*** Begin Patch\n*** Delete File: gone.txt\n*** Update File: a\n*** Move to: b\n@@ fn\n-x\n+y\n@@\n z\n*** End Patch')
  assert.deepEqual(
    files.map((f) => [f.kind, f.path, f.movePath ?? null, f.hunks.length]),
    [
      ['delete', 'gone.txt', null, 0],
      ['update', 'a', 'b', 2],
    ],
  )
})
