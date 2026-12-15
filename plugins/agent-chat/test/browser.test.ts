import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeFirstPrompt, claudeTitle, codexCwd, codexFirstPrompt, codexSessionId, formatSize, nonalnumDash, numericDesc, oneLine } from '../src/browser/parse.ts'

const j = (o: unknown) => JSON.stringify(o)

test('Claude project folder name', () => {
  assert.equal(nonalnumDash('C:\\Users\\me\\My Proj.v2'), 'C--Users-me-My-Proj-v2')
  assert.equal(nonalnumDash('/home/u/p'), '-home-u-p')
})

test('Claude title: the last ai-title in the tail, partial first line skipped', () => {
  const tail = ['ial line"}', j({ type: 'ai-title', aiTitle: 'Old title', sessionId: 's' }), j({ type: 'user', message: { content: 'x' } }), j({ type: 'ai-title', aiTitle: 'Fix  the\nbuild', sessionId: 's' }), ''].join('\n')
  assert.equal(claudeTitle(tail), 'Fix the build')
  assert.equal(claudeTitle([j({ type: 'summary', summary: 'A summary' }), ''].join('\n')), 'A summary')
  assert.equal(claudeTitle('no records'), null)
  // A record inside one long (cut) line is still found.
  assert.equal(claudeTitle('xx{"type":"ai-title","aiTitle":"Q \\"quoted\\""'), 'Q "quoted"')
})

test('Claude first prompt skips meta, commands and tool results', () => {
  const head = [
    j({ type: 'user', isMeta: true, message: { content: 'Caveat: meta' } }),
    j({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }),
    j({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    j({ type: 'user', message: { content: [{ type: 'text', text: 'Add a dark mode' }] } }),
    '{"type":"user","message":{"content":"cut',
  ].join('\n')
  assert.equal(claudeFirstPrompt(head), 'Add a dark mode')
})

test('Codex: cwd, id and first prompt from the head', () => {
  const meta = j({ timestamp: 't', type: 'session_meta', payload: { creator_account_id: 'acc', session_id: '01a270cc-85e8-7841-a149-a2dd6ce0cc81', cwd: 'C:\\work\\proj', instructions: 'long…' } })
  const head = [meta, j({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…' }] } }), j({ type: 'event_msg', payload: { type: 'user_message', message: 'Write tests' } }), ''].join('\n')
  assert.equal(codexCwd(head), 'C:\\work\\proj')
  assert.equal(codexCwd(meta.slice(0, 200)), 'C:\\work\\proj') // first line cut: raw field
  assert.equal(codexSessionId('rollout-2026-12-13T19-06-21-01a270cc-85e8-7841-a149-a2dd6ce0cc81.jsonl', head), '01a270cc-85e8-7841-a149-a2dd6ce0cc81')
  assert.equal(codexSessionId('rollout-2026-12-13T19-06-21-11111111-1111-4111-8111-111111111111.jsonl', ''), '11111111-1111-4111-8111-111111111111')
  assert.equal(codexFirstPrompt(head), 'Write tests')
})

test('formatting helpers', () => {
  assert.equal(formatSize(900), '900 B')
  assert.equal(formatSize(2048), '2 KB')
  assert.equal(formatSize(3.5 * 1024 * 1024), '3.5 MB')
  assert.deepEqual(numericDesc(['2025', '2026', 'x', '09', '10']), ['2026', '2025', '10', '09'])
  assert.equal(oneLine('a'.repeat(200), 10), 'aaaaaaaaa…')
})
