/**
 * Claude Code subagent threads. Each subagent (Agent / Task tool call) writes its own transcript
 * next to the session: `<project>/<sessionId>/subagents/agent-<agentId>.jsonl` (every record
 * `isSidechain: true`), with `agent-<agentId>.meta.json` = `{ agentType, description, toolUseId,
 * finished?, … }` beside it, `toolUseId` being the parent's tool call. After completion the
 * parent's tool result also carries `toolUseResult.agentId`.
 *
 * `ClaudeSubagents` lists those meta files, follows each agent file (tail, then appended lines)
 * and exposes the threads by the parent's tool call id. Refreshed by the session follower when
 * the parent transcript changes, and on a timer while a subagent runs.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { applyChunkWith, emptyTranscript, isObj, str, type Transcript } from '../transcript.ts'
import { applyClaudeLine } from './claude.ts'
import type { SubagentSource, SubagentThreadData } from './types'

export interface SubagentMeta {
  agentType?: string
  description?: string
  toolUseId?: string
  finished?: boolean
}

export function parseSubagentMeta(text: string): SubagentMeta | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(o)) return null
  const m: SubagentMeta = {}
  if (str(o.agentType)) m.agentType = str(o.agentType)
  if (str(o.description)) m.description = str(o.description)
  if (str(o.toolUseId)) m.toolUseId = str(o.toolUseId)
  if (typeof o.finished === 'boolean') m.finished = o.finished
  return m
}

/** `.claude/projects/<dir>/<id>.jsonl` → `.claude/projects/<dir>/<id>/subagents`. */
export function subagentsDirOf(sessionHomePath: string): string | null {
  const m = /^(.*)\.jsonl$/.exec(sessionHomePath)
  return m ? `${m[1]}/subagents` : null
}

const META = /^agent-(.+)\.meta\.json$/
/** First read of a subagent file (its tail); later reads continue from there. */
const FIRST_BYTES = 1024 * 1024
const READ_BYTES = 4 * 1024 * 1024

interface Agent {
  id: string
  meta: SubagentMeta
  path: string
  next: number | null
  t: Transcript
  thread: SubagentThreadData
  reading: boolean
}

export class ClaudeSubagents implements SubagentSource {
  private agents = new Map<string, Agent>()
  /** Parent tool call id → agent id, from parent tool results (`toolUseResult.agentId`). */
  private byResult = new Map<string, string>()
  private stopped = false
  private busy = false
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null

  private ctx: PluginContext
  private dir: string
  private onChange: () => void
  private pollMs: number

  // No parameter properties: this module runs under node's type stripping in tests.
  constructor(ctx: PluginContext, dir: string, onChange: () => void, pollMs = 2500) {
    this.ctx = ctx
    this.dir = dir
    this.onChange = onChange
    this.pollMs = pollMs
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  /** Tool call → agent links learned from the parent transcript (results with `agentId`). */
  link(toolUseId: string, agentId: string) {
    this.byResult.set(toolUseId, agentId)
  }

  threads(): ReadonlyMap<string, SubagentThreadData> {
    const out = new Map<string, SubagentThreadData>()
    for (const a of this.agents.values()) if (a.meta.toolUseId) out.set(a.meta.toolUseId, a.thread)
    for (const [toolUseId, agentId] of this.byResult) {
      const a = this.agents.get(agentId)
      if (a && !out.has(toolUseId)) out.set(toolUseId, a.thread)
    }
    return out
  }

  /** Re-list the subagents and read what they appended. Coalesces concurrent calls. */
  async refresh(): Promise<void> {
    if (this.stopped) return
    if (this.busy) {
      this.again = true
      return
    }
    this.busy = true
    try {
      do {
        this.again = false
        if (await this.pass()) this.onChange()
      } while (this.again && !this.stopped)
    } finally {
      this.busy = false
      this.schedule()
    }
  }

  private schedule() {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if ([...this.agents.values()].some((a) => a.thread.running)) this.timer = setTimeout(() => void this.refresh(), this.pollMs)
  }

  private async pass(): Promise<boolean> {
    const entries = await this.ctx.fs.list(this.dir, 'home').catch(() => [])
    let changed = false
    for (const e of entries) {
      if (this.stopped) return false
      const m = e.kind === 'file' ? META.exec(e.name) : null
      if (!m) continue
      const id = m[1]
      let a = this.agents.get(id)
      if (a && a.meta.finished === true && a.next !== null && !a.thread.running) continue // done: nothing more to read
      const meta = parseSubagentMeta(await this.ctx.fs.readText(`${this.dir}/${e.name}`, 'home').catch(() => '')) ?? a?.meta ?? {}
      if (!a) {
        const t = emptyTranscript({ sidechain: true })
        a = { id, meta, path: `${this.dir}/agent-${id}.jsonl`, next: null, t, thread: { items: [], agentType: meta.agentType, running: meta.finished !== true }, reading: false }
        this.agents.set(id, a)
        changed = true
      }
      const metaChanged = a.meta.finished !== meta.finished || a.meta.toolUseId !== meta.toolUseId || a.meta.agentType !== meta.agentType
      a.meta = meta
      if ((await this.read(a)) || metaChanged) {
        a.thread = { items: [...a.t.items], agentType: meta.agentType, running: meta.finished !== true }
        changed = true
      }
    }
    return changed
  }

  /** Read what the agent's file gained. True when its items changed. */
  private async read(a: Agent): Promise<boolean> {
    let changed = false
    try {
      if (a.next === null) {
        const r = await this.ctx.fs.tail(a.path, 'home', { maxBytes: FIRST_BYTES, lines: true })
        changed = applyChunkWith(applyClaudeLine, a.t, r.text)
        a.next = r.nextOffset
      }
      for (;;) {
        const r = await this.ctx.fs.readRange(a.path, 'home', { offset: a.next, maxBytes: READ_BYTES, lines: true })
        if (r.truncated) {
          a.t = emptyTranscript({ sidechain: true })
          a.next = null
          return (await this.read(a)) || true
        }
        a.next = r.nextOffset
        if (r.text && applyChunkWith(applyClaudeLine, a.t, r.text)) changed = true
        if (r.eof || !r.text) break
      }
    } catch {
      // Not written yet: next pass.
    }
    return changed
  }
}

/** `ChatProvider.subagents` for Claude Code. */
export function claudeSubagents(ctx: PluginContext, sessionHomePath: string, onChange: () => void): SubagentSource | null {
  const dir = subagentsDirOf(sessionHomePath)
  return dir ? new ClaudeSubagents(ctx, dir, onChange) : null
}
