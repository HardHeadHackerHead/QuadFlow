import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChunk, emptyTranscript, prependChunk } from '../src/parse.ts'
import { classifyUserText, humanizeTag, parsePeerMessages, parseTaskNotifications, tagText } from '../src/providers/claudeSpecial.ts'
import { formatContext, formatCount, formatDuration, shortModel } from '../src/rows/specialFormat.ts'

const L = (o: unknown) => JSON.stringify(o)
let n = 0
const user = (content: unknown, extra: object = {}) => L({ type: 'user', uuid: `u${n++}`, message: { role: 'user', content }, ...extra })
const asst = (content: unknown[], message: object = {}, extra: object = {}) =>
  L({ type: 'assistant', uuid: `a${n++}`, message: { role: 'assistant', content, ...message }, ...extra })

const TASK =
  '<task-notification>\n<task-id>bx1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>C:\\tmp\\out.txt</output-file>\n' +
  '<status>completed</status>\n<summary>Build the docs</summary>\n<note>Read the output file.</note>\n<result>All **done**.</result>\n' +
  '<usage><subagent_tokens>12345</subagent_tokens><tool_uses>7</tool_uses><duration_ms>4200</duration_ms></usage>\n</task-notification>'

test('tagText reads the first tag, with attributes', () => {
  assert.equal(tagText('<a-b x="1"> hi </a-b>', 'a-b'), 'hi')
  assert.equal(tagText('<a>1</a>', 'b'), null)
  assert.equal(tagText('<a>unclosed', 'a'), null)
})

test('task notifications: all fields and usage', () => {
  const [t] = parseTaskNotifications(TASK, 'id', null)
  assert.equal(t.kind, 'task')
  assert.equal(t.taskId, 'bx1')
  assert.equal(t.toolUseId, 'toolu_1')
  assert.equal(t.status, 'completed')
  assert.equal(t.summary, 'Build the docs')
  assert.equal(t.result, 'All **done**.')
  assert.equal(t.note, 'Read the output file.')
  assert.equal(t.outputFile, 'C:\\tmp\\out.txt')
  assert.deepEqual(t.usage, { tokens: 12345, toolUses: 7, durationMs: 4200 })
  // Minimal form
  const [m] = parseTaskNotifications('<task-notification><task-id>x</task-id><status>failed</status><summary>s</summary></task-notification>', 'i', null)
  assert.equal(m.status, 'failed')
  assert.equal(m.usage, undefined)
  assert.equal(m.result, undefined)
})

test('peer messages: agent-message and teammate-message', () => {
  const a = parsePeerMessages('Another Claude session sent a message:\n<agent-message from="ac-tests">Body with <pid> text\n\n- a</agent-message>\n\nThat "x" is an agent…', 'id', null)
  assert.equal(a.length, 1)
  assert.equal(a[0].from, 'ac-tests')
  assert.equal(a[0].text, 'Body with <pid> text\n\n- a')
  const b = parsePeerMessages('<teammate-message teammate_id="lead" color="blue">hello</teammate-message>', 'id', null)
  assert.equal(b[0].from, 'lead')
  assert.equal(b[0].color, 'blue')
  assert.equal(b[0].text, 'hello')
})

test('classifyUserText: kinds', () => {
  assert.equal(classifyUserText('just a prompt', 'i', null), null)
  assert.equal(classifyUserText('<div>html the user pasted</div>', 'i', null), null, 'plain HTML tags stay user text')
  const intr = classifyUserText('[Request interrupted by user for tool use]', 'i', null)
  assert.ok(intr?.kind === 'items' && intr.items[0].kind === 'notice' && intr.items[0].tone === 'muted')
  const sh = classifyUserText('<bash-input>ls -la</bash-input>', 'i', null)
  assert.ok(sh?.kind === 'items' && sh.items[0].kind === 'shell' && sh.items[0].command === 'ls -la' && !sh.items[0].done)
  const out = classifyUserText('<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>', 'i', null)
  assert.deepEqual(out, { kind: 'shellOutput', stdout: 'a\nb', stderr: '' })
  const mem = classifyUserText('<user-memory-input>use tabs</user-memory-input>', 'i', null)
  assert.ok(mem?.kind === 'items' && mem.items[0].kind === 'memory' && mem.items[0].text === 'use tabs')
  const unk = classifyUserText('<some-new-tag>payload</some-new-tag>', 'i', null)
  assert.ok(unk?.kind === 'items' && unk.items[0].kind === 'notice')
  const notice = unk.items[0] as { text: string; detail?: string }
  assert.equal(notice.text, 'Some new tag')
  assert.equal(notice.detail, 'payload')
  assert.equal(humanizeTag('local_command-caveat'), 'Local command caveat')
})

test('parser: special user records are not user bubbles', () => {
  const t = emptyTranscript()
  applyChunk(
    t,
    [
      user('hi'),
      user(TASK, { origin: { kind: 'task-notification' } }),
      user('Another Claude session sent a message:\n<agent-message from="peer">report</agent-message>\n\nexplanation', { isMeta: true }),
      user('<bash-input>git status</bash-input>'),
      user('<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>'),
      user([{ type: 'text', text: '[Request interrupted by user]' }]),
      user('<local-command-caveat>Caveat: …</local-command-caveat>', { isMeta: true }),
      user('[Image: source: C:\\x.png]', { isMeta: true }),
    ].join('\n'),
  )
  assert.deepEqual(
    t.items.map((i) => i.kind),
    ['user', 'task', 'peer', 'shell', 'notice'],
  )
  const shell = t.items[3]
  assert.ok(shell.kind === 'shell' && shell.done && shell.stdout === 'clean' && shell.command === 'git status')
})

test('parser: session meta (title precedence, model, context)', () => {
  const t = emptyTranscript()
  applyChunk(t, L({ type: 'ai-title', aiTitle: 'Fix the parser', sessionId: 's' }))
  assert.equal(t.meta?.title, 'Fix the parser')
  applyChunk(t, L({ type: 'summary', summary: 'Older summary' }))
  assert.equal(t.meta?.title, 'Fix the parser', 'a summary never replaces an ai title')
  applyChunk(t, L({ type: 'custom-title', customTitle: 'Mine' }))
  assert.equal(t.meta?.title, 'Mine')
  const rev = t.rev
  applyChunk(t, asst([{ type: 'text', text: 'ok' }], { model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000, output_tokens: 50 } }))
  assert.equal(t.meta?.model, 'claude-opus-5-5')
  assert.equal(t.meta?.contextTokens, 102010)
  assert.equal(t.meta?.contextWindow, undefined)
  assert.ok(t.rev > rev)
  // Sidechain usage is ignored.
  applyChunk(t, asst([{ type: 'text', text: 'sub' }], { model: 'claude-haiku', usage: { input_tokens: 5 } }, { isSidechain: true }))
  assert.equal(t.meta?.model, 'claude-opus-5-5')
  // A placeholder model (API errors) is ignored.
  applyChunk(t, asst([{ type: 'text', text: 'x' }], { model: '<synthetic>' }))
  assert.equal(t.meta?.model, 'claude-opus-5-5')
  // Prepending older history keeps the newer facts and the stronger title.
  const merged = prependChunk(t, L({ type: 'ai-title', aiTitle: 'Old' }))
  assert.equal(merged.meta?.title, 'Mine')
  assert.equal(merged.meta?.model, 'claude-opus-5-5')
})

test('formatting helpers', () => {
  assert.equal(formatCount(950), '950')
  assert.equal(formatCount(12345), '12.3k')
  assert.equal(formatCount(128000), '128k')
  assert.equal(formatCount(1_000_000), '1M')
  assert.equal(formatDuration(850), '850ms')
  assert.equal(formatDuration(4200), '4.2s')
  assert.equal(formatDuration(125000), '2m 05s')
  assert.equal(formatContext(128000, 1_000_000), '128k / 1M')
  assert.equal(formatContext(128000, undefined), '128k tokens')
  assert.equal(formatContext(undefined, undefined), null)
  assert.equal(shortModel('claude-opus-4-5-20251101'), 'opus-4-5')
  assert.equal(shortModel('claude-sonnet-4-5[1m]'), 'sonnet-4-5 (1M)')
})

test('messages typed while Claude works: queued, then shown where Claude read them', () => {
  const t = emptyTranscript()
  const L = (o: unknown) => JSON.stringify(o)
  applyChunk(t, L({ type: 'queue-operation', operation: 'enqueue', content: 'also fix the lists', sessionId: 's' }))
  applyChunk(t, L({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification><summary>x</summary></task-notification>', sessionId: 's' }))
  assert.deepEqual(t.queued?.map((q) => q.text), ['also fix the lists'])
  applyChunk(t, L({ type: 'queue-operation', operation: 'remove', content: 'also fix the lists', reason: 'absorbed_mid_turn', sessionId: 's' }))
  assert.equal(t.queued?.length, 0)
  applyChunk(t, L({ type: 'attachment', uuid: 'a1', attachment: { type: 'queued_command', prompt: 'also fix the lists', commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true } }))
  applyChunk(t, L({ type: 'attachment', uuid: 'a2', attachment: { type: 'queued_command', prompt: '<task-notification/>', commandMode: 'task-notification', origin: { kind: 'task-notification' } } }))
  const users = t.items.filter((i) => i.kind === 'user')
  assert.equal(users.length, 1)
  assert.ok(users[0].kind === 'user' && users[0].queued && users[0].text === 'also fix the lists')
  // The notification is read too; then a plain dequeue (next turn) takes the head.
  applyChunk(t, L({ type: 'queue-operation', operation: 'remove', content: '<task-notification><summary>x</summary></task-notification>', sessionId: 's' }))
  applyChunk(t, L({ type: 'queue-operation', operation: 'enqueue', content: 'next', sessionId: 's' }))
  applyChunk(t, L({ type: 'queue-operation', operation: 'dequeue', sessionId: 's' }))
  assert.equal(t.queued?.length, 0)
})

test('queue: ↑ in the CLI (popAll) clears your queued messages; dequeue takes the real head', () => {
  const t = emptyTranscript()
  const L = (o: unknown) => JSON.stringify(o)
  const q = (operation: string, content?: string) => applyChunk(t, L({ type: 'queue-operation', operation, content, sessionId: 's' }))
  q('enqueue', '<agent-message from="x">hi</agent-message>')
  q('enqueue', 'mine one')
  q('enqueue', 'mine two')
  assert.deepEqual(t.queued?.map((m) => m.text), ['mine one', 'mine two'])
  q('dequeue') // takes the agent message at the head, not "mine one"
  assert.deepEqual(t.queued?.map((m) => m.text), ['mine one', 'mine two'])
  q('popAll', 'mine one\nmine two')
  assert.equal(t.queued?.length, 0)
  q('enqueue', 'again')
  q('remove', 'again')
  assert.equal(t.queued?.length, 0)
})
