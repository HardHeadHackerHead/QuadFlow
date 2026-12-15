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
import { applyChunkWith, emptyTranscript, isObj, str, type ChatItem, type Transcript } from '../transcript.ts'
import { applyClaudeLine } from './claude.ts'
import type { SubagentSource, SubagentThreadData } from './types'

export interface SubagentMeta {
  agentType?: string
  description?: string
  toolUseId?: string
  finished?: boolean
  name?: string
  spawnDepth?: number
  parentAgentId?: string
  /** `requestShape: "background"`. */
  background?: boolean
  /**
   * The model it was asked to run on (`model`: an id, or an alias like "sonnet"). Not
   * `pickedEffortModel`, which is the parent's model.
   */
  model?: string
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
  if (str(o.name)) m.name = str(o.name)
  if (typeof o.spawnDepth === 'number' && Number.isFinite(o.spawnDepth)) m.spawnDepth = o.spawnDepth
  if (str(o.parentAgentId)) m.parentAgentId = str(o.parentAgentId)
  if (o.requestShape === 'background') m.background = true
  if (str(o.model)) m.model = str(o.model)
  return m
}

/** The thread facts of an agent (items aside). */
function threadOf(id: string, meta: SubagentMeta, items: ChatItem[], ranOn?: string): SubagentThreadData {
  const t: SubagentThreadData = { items, agentType: meta.agentType, running: meta.finished !== true, agentId: id }
  if (meta.name) t.name = meta.name
  if (meta.description) t.description = meta.description
  if (meta.spawnDepth !== undefined) t.spawnDepth = meta.spawnDepth
  if (meta.parentAgentId) t.parentAgentId = meta.parentAgentId
  if (meta.background) t.background = true
  if (ranOn) t.model = ranOn
  if (meta.model) t.requestedModel = meta.model
  return t
}

const sameMeta = (a: SubagentMeta, b: SubagentMeta) =>
  a.finished === b.finished &&
  a.toolUseId === b.toolUseId &&
  a.agentType === b.agentType &&
  a.name === b.name &&
  a.description === b.description &&
  a.spawnDepth === b.spawnDepth &&
  a.parentAgentId === b.parentAgentId &&
  a.background === b.background &&
  a.model === b.model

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
  /** Size of its transcript file at the last read (a finished agent is re-read when it grows: resumed). */
  size: number
}

export class ClaudeSubagents implements SubagentSource {
  private agents = new Map<string, Agent>()
  /** Parent tool call id → agent id, from parent tool results (`toolUseResult.agentId`). */
  private byResult = new Map<string, string>()
  private stopped = false
  private busy = false
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private alive = 0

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

  keepAlive(on: boolean) {
    this.alive = Math.max(0, this.alive + (on ? 1 : -1))
    if (on) void this.refresh()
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
    if (this.alive > 0 || [...this.agents.values()].some((a) => a.thread.running)) this.timer = setTimeout(() => void this.refresh(), this.pollMs)
  }

  private async pass(): Promise<boolean> {
    const entries = await this.ctx.fs.list(this.dir, 'home').catch(() => [])
    let changed = false
    const sizes = new Map<string, number>()
    for (const e of entries) if (e.kind === 'file') sizes.set(e.name, e.size)
    for (const e of entries) {
      if (this.stopped) return false
      const m = e.kind === 'file' ? META.exec(e.name) : null
      if (!m) continue
      const id = m[1]
      let a = this.agents.get(id)
      // Done and its file did not grow (a resumed agent appends): nothing more to read.
      if (a && a.meta.finished === true && a.next !== null && !a.thread.running && (sizes.get(`agent-${id}.jsonl`) ?? a.size) === a.size) continue
      const meta = parseSubagentMeta(await this.ctx.fs.readText(`${this.dir}/${e.name}`, 'home').catch(() => '')) ?? a?.meta ?? {}
      if (!a) {
        const t = emptyTranscript({ sidechain: true })
        a = { id, meta, path: `${this.dir}/agent-${id}.jsonl`, next: null, t, thread: threadOf(id, meta, []), reading: false, size: -1 }
        this.agents.set(id, a)
        changed = true
      }
      const metaChanged = !sameMeta(a.meta, meta)
      a.meta = meta
      a.size = sizes.get(`agent-${id}.jsonl`) ?? a.size
      if ((await this.read(a)) || metaChanged) {
        a.thread = threadOf(id, meta, [...a.t.items], a.t.meta?.model)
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
