import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginContext } from '@quadflow/plugin-api'
import { applyChunk, emptyTranscript } from '../src/parse.ts'
import { ClaudeSubagents, parseSubagentMeta, subagentsDirOf } from '../src/providers/claudeSubagents.ts'

const L = (o: unknown) => JSON.stringify(o)

test('meta, dir and sidechain parsing; agentId on results', () => {
  assert.equal(subagentsDirOf('.claude/projects/-p/abc.jsonl'), '.claude/projects/-p/abc/subagents')
  assert.deepEqual(parseSubagentMeta(L({ agentType: 'Explore', description: 'look', toolUseId: 'toolu_1', spawnDepth: 1 })), { agentType: 'Explore', description: 'look', toolUseId: 'toolu_1', spawnDepth: 1 })
  assert.deepEqual(parseSubagentMeta(L({ name: 'ac-x', parentAgentId: 'p1', spawnDepth: 2, requestShape: 'background', pickedEffortModel: 'claude-opus-5-5', model: 'haiku' })), {
    name: 'ac-x',
    parentAgentId: 'p1',
    spawnDepth: 2,
    background: true,
    // The requested model; `pickedEffortModel` is the parent's, not the agent's.
    model: 'haiku',
  })
  assert.deepEqual(parseSubagentMeta(L({ finished: true })), { finished: true })
  assert.equal(parseSubagentMeta('{'), null)

  const side = L({ type: 'assistant', isSidechain: true, uuid: 'a', message: { content: [{ type: 'text', text: 'sub' }] } })
  const main = emptyTranscript()
  applyChunk(main, side)
  assert.equal(main.items.length, 0, 'the main transcript skips sidechain records')
  const sub = emptyTranscript({ sidechain: true })
  applyChunk(sub, side)
  assert.equal(sub.items.length, 1)

  applyChunk(main, L({ type: 'assistant', uuid: 'b', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: {} }] } }))
  applyChunk(main, L({ type: 'user', uuid: 'c', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] }, toolUseResult: { agentId: 'x1', status: 'completed' } }))
  const tool = main.items[0]
  assert.ok(tool.kind === 'tool' && tool.result?.agentId === 'x1')
})

/** In-memory home folder with the fs calls ClaudeSubagents uses. */
function fakeCtx(files: Map<string, string>): PluginContext {
  const enc = (s: string) => new TextEncoder().encode(s)
  const range = (p: string, offset: number) => {
    const t = files.get(p)
    if (t === undefined) throw new Error('not found')
    const b = enc(t)
    if (offset > b.length) return { text: '', offset, nextOffset: offset, size: b.length, eof: true, truncated: true }
    let end = b.length
    while (end > offset && b[end - 1] !== 10) end-- // complete lines only
    return { text: new TextDecoder().decode(b.slice(offset, end)), offset, nextOffset: end, size: b.length, eof: true, truncated: false }
  }
  const fs = {
    list: async (dir: string) =>
      [...files.keys()].filter((k) => k.startsWith(dir + '/') && !k.slice(dir.length + 1).includes('/')).map((k) => ({ name: k.slice(dir.length + 1), kind: 'file', size: files.get(k)!.length, modifiedAt: 0 })),
    readText: async (p: string) => {
      const t = files.get(p)
      if (t === undefined) throw new Error('not found')
      return t
    },
    tail: async (p: string) => range(p, 0),
    readRange: async (p: string, _s: string, o: { offset: number }) => range(p, o.offset),
  }
  return { fs } as unknown as PluginContext
}

test('follows subagent files by the parent tool call, until finished', async () => {
  const dir = '.claude/projects/-p/s1/subagents'
  const files = new Map<string, string>()
  const rec = (text: string) => L({ type: 'assistant', isSidechain: true, agentId: 'a1', uuid: text, message: { content: [{ type: 'text', text }] } }) + '\n'
  files.set(`${dir}/agent-a1.meta.json`, L({ agentType: 'Explore', toolUseId: 'toolu_A' }))
  files.set(`${dir}/agent-a1.jsonl`, L({ type: 'user', isSidechain: true, uuid: 'p', parentUuid: null, message: { content: 'find it' } }) + '\n' + rec('one'))
  let changes = 0
  const subs = new ClaudeSubagents(fakeCtx(files), dir, () => changes++, 10)
  await subs.refresh()
  const t1 = subs.threads().get('toolu_A')
  assert.ok(t1)
  assert.deepEqual(t1.items.map((i) => i.kind), ['user', 'assistant'])
  assert.equal(t1.running, true)
  assert.equal(t1.agentType, 'Explore')

  // Unchanged: same thread object.
  await subs.refresh()
  assert.equal(subs.threads().get('toolu_A'), t1)

  files.set(`${dir}/agent-a1.jsonl`, files.get(`${dir}/agent-a1.jsonl`)! + rec('two'))
  files.set(`${dir}/agent-a1.meta.json`, L({ agentType: 'Explore', toolUseId: 'toolu_A', finished: true }))
  await subs.refresh()
  const t2 = subs.threads().get('toolu_A')
  assert.ok(t2 && t2 !== t1, 'a changed thread is a new object')
  assert.equal(t2.items.length, 3)
  assert.equal(t2.running, false)

  // Finished: not re-read while its file does not grow; a resumed agent (you messaged it) appends.
  await subs.refresh()
  assert.equal(subs.threads().get('toolu_A'), t2)
  files.set(`${dir}/agent-a1.jsonl`, files.get(`${dir}/agent-a1.jsonl`)! + rec('three'))
  await subs.refresh()
  assert.equal(subs.threads().get('toolu_A')?.items.length, 4, 'a resumed agent is followed again')

  // A second agent known only through the parent's tool result.
  files.set(`${dir}/agent-b2.meta.json`, L({ agentType: 'general-purpose' }))
  files.set(`${dir}/agent-b2.jsonl`, rec('b'))
  subs.link('toolu_B', 'b2')
  await subs.refresh()
  assert.equal(subs.threads().get('toolu_B')?.items.length, 1)
  assert.ok(changes >= 3)
  subs.stop()
})
