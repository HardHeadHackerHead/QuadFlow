/**
 * Subagents and background work of a session, derived from its transcript and the subagent
 * threads (`providers/claudeSubagents.ts`): one `AgentRun` per Agent / Task call (nested ones
 * included, found in their parent's thread), one `ShellTask` per backgrounded command, and the
 * links between a run and the transcript items that report on it later (a background agent's
 * `<task-notification>`, its hand-back message). Pure and DOM-free (unit-tested in
 * `test/subagents-model.test.ts`).
 *
 * Status of an Agent call:
 * - no result yet: running (a finished thread without a result: done — interrupted runs end with
 *   an error result);
 * - an error result: error (stopped when it says it was interrupted / cancelled);
 * - a background launch (`isAsync`): running until its task-notification says how it ended, its
 *   thread is marked finished, or a later turn ended with no background agents pending;
 * - else done; the result text is the report.
 */
import { toolSummary, type ChatItem, type TaskUsage, type Transcript } from '../transcript.ts'
import type { SubagentThreadData } from '../providers/types'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>
type TaskItem = Extract<ChatItem, { kind: 'task' }>
type PeerItem = Extract<ChatItem, { kind: 'peer' }>

export type RunStatus = 'running' | 'done' | 'error' | 'stopped'

export interface AgentRun {
  /** The parent's tool call id (unique per run). */
  key: string
  agentId?: string
  /** Its name (meta `name`): how the CLI's agent panel labels it and `SendMessage` reaches it. */
  name?: string
  agentType: string
  description: string
  prompt: string
  model?: string
  status: RunStatus
  /** Runs in the background (launched so, or sent there with Ctrl+B). */
  background: boolean
  startedAt: number | null
  endedAt: number | null
  /** 1 = spawned by the main session. */
  depth: number
  /** The run that spawned it (nested agents). */
  parentKey?: string
  children: string[]
  /** Tool calls so far (its thread), else the run's totals. */
  toolCount: number
  /** What it does now (running) or did last: "Read src/foo.ts". */
  lastTool?: string
  report?: string
  usage?: TaskUsage
  /** Error text of a failed / stopped run. */
  error?: string
  thread: SubagentThreadData | null
  /** Transcript items that report on this run later (notification, hand-back), linked to it. */
  noticeIds: string[]
  /** The hand-back message that carries its report, when there is one (shown instead of the notification). */
  handbackId?: string
  /** The Agent tool item itself. */
  item: ToolItem
  /** Not Claude Code: a Codex `spawn_agent` call (no thread). */
  codex?: boolean
}

export interface ShellTask {
  key: string
  taskId: string
  label: string
  command: string
  status: RunStatus
  startedAt: number | null
  endedAt: number | null
  outputFile?: string
}

export interface AgentRuns {
  /** By the parent tool call id. */
  byKey: Map<string, AgentRun>
  /** Top-level runs first-to-last, each followed by its nested runs (depth-first). */
  order: string[]
  shells: ShellTask[]
  /** Transcript item id (task-notification, hand-back) → the run it reports on. */
  linked: Map<string, string>
  /** Running agents / background shells. */
  runningAgents: number
  runningShells: number
  /** A foreground agent or command is running (Ctrl+B can send it to the background). */
  foreground: boolean
  /** The session's own model (its latest reply), to tell agents on another model apart. */
  sessionModel?: string
}

export const AGENT_TOOLS = new Set(['Agent', 'Task'])
/** Codex's subagent tool. */
export const CODEX_SPAWN = 'spawn_agent'
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
/** Nesting deeper than this is not followed (the CLI caps it at 3 by default). */
const MAX_DEPTH = 8

const s = (v: unknown): string => (typeof v === 'string' ? v : '')
const time = (at: string | null | undefined): number | null => {
  if (!at) return null
  const n = Date.parse(at)
  return Number.isFinite(n) ? n : null
}

const STOPPED = /\b(interrupted|cancell?ed|stopped|killed|aborted)\b/i

/** A task-notification `status` as a run status. */
export function notificationStatus(status: string): RunStatus {
  const st = status.trim().toLowerCase()
  if (/^(completed?|done|success|succeeded|finished)$/.test(st)) return 'done'
  if (/^(killed|stopped|cancell?ed|aborted|interrupted)$/.test(st)) return 'stopped'
  if (/^(failed|error|errored)$/.test(st)) return 'error'
  if (/^(running|started|pending|in_progress)$/.test(st)) return 'running'
  return 'done'
}

/**
 * The report part of a sync Agent result: Claude Code appends `agentId: … (for resuming …)` and a
 * `<usage>` block after the subagent's final message.
 */
export function cleanReport(text: string): string {
  let t = text.replace(/\r\n/g, '\n')
  const usage = t.search(/\n*<usage>[\s\S]*<\/usage>\s*$/)
  if (usage >= 0) t = t.slice(0, usage)
  t = t.replace(/\n+agentId: [^\n]*(\n[^\n]*)?\s*$/, '')
  return t.trim()
}

/** A hand-back message's report: the text after the frame, de-indented. */
export function handbackReport(p: PeerItem): string {
  if (p.report) return p.report.trim()
  const t = p.text.replace(/\r\n/g, '\n')
  const m = /The report follows:\n/.exec(t)
  if (!t.startsWith('[Subagent hand-back]') || !m) return t.trim()
  return t
    .slice(m.index + m[0].length)
    .split('\n')
    .map((l) => l.replace(/^ {2}/, ''))
    .join('\n')
    .trim()
}

/** A notification result that only says where the report went. */
const isPointer = (r: string) => /^This agent's report was delivered to you as a message/i.test(r.trim())

/** "Read src/foo.ts" for a tool item. */
export function describeTool(t: ToolItem, cwd?: string): string {
  const name = t.name.startsWith('mcp__') ? t.name.split('__').slice(1).join(' · ') : t.name
  const sum = toolSummary(t.name, t.input, cwd).replace(/\s+/g, ' ').trim()
  return sum ? `${name} ${sum.length > 90 ? sum.slice(0, 89) + '…' : sum}` : name
}

interface Facts {
  /** Notifications by task id and by tool use id, latest last. */
  tasks: Map<string, TaskItem[]>
  /** Hand-back messages by sender (agent id). */
  peers: Map<string, PeerItem[]>
  pending?: { count: number; at: number | null }
  /** Tasks stopped with TaskStop / KillShell (no notification follows): task id → when. */
  stopped: Map<string, string | null>
  /** Teammates (agent teams) by name: their latest state from the lead's side. */
  teammates: Map<string, { state: 'idle' | 'busy' | 'shutdown'; at: string | null }>
}

const STOP_TOOLS = new Set(['TaskStop', 'KillShell', 'KillBash'])
const str0 = (v: unknown) => (typeof v === 'string' ? v : '')

/** A teammate message's state: an idle notification / an approved shutdown, else null. */
function teammateEvent(text: string): 'idle' | 'shutdown' | null {
  if (!text.trimStart().startsWith('{')) return null
  try {
    const o = JSON.parse(text) as { type?: string; approve?: boolean }
    if (o.type === 'idle_notification') return 'idle'
    if (o.type === 'shutdown_response' && o.approve === true) return 'shutdown'
    if (o.type === 'shutdown_approved') return 'shutdown'
  } catch {
    // not a protocol message
  }
  return null
}

function factsOf(items: readonly ChatItem[], meta: Transcript['meta']): Facts {
  const tasks = new Map<string, TaskItem[]>()
  const peers = new Map<string, PeerItem[]>()
  const add = <T>(m: Map<string, T[]>, k: string | undefined, v: T) => {
    if (!k) return
    const l = m.get(k)
    if (l) l.push(v)
    else m.set(k, [v])
  }
  const stopped = new Map<string, string | null>()
  const teammates = new Map<string, { state: 'idle' | 'busy' | 'shutdown'; at: string | null }>()
  for (const it of items) {
    if (it.kind === 'task') {
      add(tasks, it.taskId, it)
      if (it.toolUseId && it.toolUseId !== it.taskId) add(tasks, it.toolUseId, it)
    } else if (it.kind === 'peer') {
      add(peers, it.taskId || it.from, it)
      const ev = teammateEvent(it.text)
      if (ev && it.from) teammates.set(it.from, { state: ev, at: it.at })
      else if (it.from && teammates.get(it.from)?.state !== 'shutdown') teammates.set(it.from, { state: 'busy', at: it.at })
    } else if (it.kind === 'tool') {
      // A stop that worked ends the task (no notification is written for it).
      if (STOP_TOOLS.has(it.name) && it.result && !it.result.isError) {
        const id = str0(it.input.task_id) || str0(it.input.shell_id) || str0(it.input.bash_id)
        if (id && !/not found|no (such|running) task|failed/i.test(it.result.text)) stopped.set(id, it.at)
      }
      // A message to a teammate puts it to work again.
      if (it.name === 'SendMessage') {
        const to = str0(it.input.to).replace(/^@/, '')
        if (to && to !== '*' && teammates.get(to)?.state !== 'shutdown') teammates.set(to, { state: 'busy', at: it.at })
      }
    }
  }
  const f: Facts = { tasks, peers, stopped, teammates }
  if (meta?.pendingBackgroundAgents !== undefined) f.pending = { count: meta.pendingBackgroundAgents, at: time(meta.pendingBackgroundAgentsAt) }
  return f
}

const last = <T>(l: T[] | undefined): T | undefined => (l && l.length ? l[l.length - 1] : undefined)

function runOf(item: ToolItem, thread: SubagentThreadData | null, facts: Facts, depth: number, parentKey: string | undefined): AgentRun {
  const r = item.result
  const agentId = r?.agentId ?? thread?.agentId
  const startedAt = time(item.at)
  const run: AgentRun = {
    key: item.toolUseId,
    agentType: s(item.input.subagent_type) || thread?.agentType || 'agent',
    description: s(item.input.description) || thread?.description || '',
    prompt: s(item.input.prompt),
    status: 'running',
    background: r?.async === true || thread?.background === true || item.input.run_in_background === true,
    startedAt,
    endedAt: null,
    depth: thread?.spawnDepth ?? depth,
    children: [],
    toolCount: 0,
    thread,
    noticeIds: [],
    item,
  }
  if (agentId) run.agentId = agentId
  if (thread?.name || s(item.input.name)) run.name = thread?.name || s(item.input.name)
  // What it ran on (its replies, the result's `resolvedModel`), else what it was asked for.
  const asked = thread?.requestedModel ?? s(item.input.model)
  // "inherit" (the session's model) says nothing until it replies.
  const model = thread?.model ?? r?.model ?? (asked && asked !== 'inherit' ? asked : undefined)
  if (model) run.model = model
  if (parentKey) run.parentKey = parentKey

  // Thread activity.
  const tools = thread ? thread.items.filter((x): x is ToolItem => x.kind === 'tool') : []
  run.toolCount = tools.length
  const lastTool = last(tools)
  if (lastTool) run.lastTool = describeTool(lastTool)
  const lastAt = thread ? time(last(thread.items.filter((x) => x.at))?.at) : null

  // Later reports on it: notifications (by agent id or tool call), hand-back messages.
  const notes = [...(agentId ? (facts.tasks.get(agentId) ?? []) : []), ...(facts.tasks.get(item.toolUseId) ?? [])]
  const uniqNotes = [...new Map(notes.map((n) => [n.id, n])).values()]
  const note = uniqNotes.sort((a, b) => (time(a.at) ?? 0) - (time(b.at) ?? 0))[uniqNotes.length - 1]
  const hand = agentId ? last((facts.peers.get(agentId) ?? []).filter((p) => p.handback || p.from === agentId)) : undefined
  for (const n of uniqNotes) run.noticeIds.push(n.id)
  for (const p of agentId ? (facts.peers.get(agentId) ?? []) : []) if (p.handback) run.noticeIds.push(p.id)
  if (hand?.handback) run.handbackId = hand.id

  if (!r) {
    // No result yet. A finished thread without one: the run ended (the result is on its way).
    run.status = thread && thread.running === false ? 'done' : 'running'
  } else if (r.isError) {
    run.status = STOPPED.test(r.text) ? 'stopped' : 'error'
    run.error = r.text.trim()
  } else if (r.async) {
    run.background = true
    const mate = s(item.input.name) ? facts.teammates.get(s(item.input.name)) : undefined
    if (note) run.status = notificationStatus(note.status)
    else if (agentId && facts.stopped.has(agentId)) run.status = 'stopped'
    // A teammate is done when it reported idle (or shut down) and nobody gave it work since.
    else if (mate && mate.state !== 'busy' && (time(mate.at) ?? 0) >= (startedAt ?? 0)) run.status = 'done'
    else if (thread && thread.running === false) run.status = 'done'
    else if (facts.pending && facts.pending.count === 0 && startedAt !== null && facts.pending.at !== null && facts.pending.at > startedAt) run.status = 'done'
    else run.status = 'running'
    if (note?.usage) run.usage = note.usage
    if (hand) run.report = handbackReport(hand)
    else if (note?.result && !isPointer(note.result)) run.report = note.result.trim()
    if (run.status !== 'running') run.endedAt = time(note?.at) ?? time(hand?.at) ?? lastAt
    if (run.status === 'error' || run.status === 'stopped') run.error = note?.summary || note?.result
  } else {
    run.status = 'done'
    const text = cleanReport(r.text)
    if (text) run.report = text
    if (r.usage) run.usage = r.usage
  }
  if (run.status !== 'running' && run.endedAt === null) {
    if (run.usage?.durationMs !== undefined && startedAt !== null) run.endedAt = startedAt + run.usage.durationMs
    else run.endedAt = lastAt
  }
  if (run.toolCount === 0 && run.usage?.toolUses !== undefined) run.toolCount = run.usage.toolUses
  return run
}

/** A Codex `spawn_agent` call (no thread file to follow). */
function codexRunOf(item: ToolItem): AgentRun {
  const r = item.result
  const status: RunStatus = !r ? 'running' : r.isError ? 'error' : 'done'
  return {
    key: item.toolUseId,
    agentType: 'agent',
    description: s(item.input.task_name).replace(/_/g, ' '),
    prompt: s(item.input.message),
    model: s(item.input.model) || undefined,
    status,
    background: true,
    startedAt: time(item.at),
    endedAt: null,
    depth: 1,
    children: [],
    toolCount: 0,
    thread: null,
    noticeIds: [],
    item,
    codex: true,
    ...(r?.isError ? { error: r.text } : {}),
  }
}

function shellOf(item: ToolItem, facts: Facts): ShellTask | null {
  const taskId = item.result?.backgroundTaskId
  if (!taskId) return null
  const note = last(facts.tasks.get(taskId)) ?? last(facts.tasks.get(item.toolUseId))
  const command = s(item.input.command)
  const t: ShellTask = {
    key: item.toolUseId,
    taskId,
    label: s(item.input.description) || command,
    command,
    status: note ? notificationStatus(note.status) : facts.stopped.has(taskId) ? 'stopped' : 'running',
    startedAt: time(item.at),
    endedAt: note ? time(note.at) : facts.stopped.has(taskId) ? time(facts.stopped.get(taskId) ?? null) : null,
  }
  if (note?.outputFile) t.outputFile = note.outputFile
  return t
}

/**
 * Everything running on the session's behalf, from its transcript `items` (+ `meta`) and the
 * subagent threads by parent tool call id.
 */
export function deriveRuns(items: readonly ChatItem[], threads: ReadonlyMap<string, SubagentThreadData> | null | undefined, meta?: Transcript['meta']): AgentRuns {
  const facts = factsOf(items, meta)
  const out: AgentRuns = { byKey: new Map(), order: [], shells: [], linked: new Map(), runningAgents: 0, runningShells: 0, foreground: false }
  if (meta?.model) out.sessionModel = meta.model
  const seen = new Set<string>()

  const walk = (list: readonly ChatItem[], depth: number, parentKey: string | undefined, top: boolean) => {
    for (const it of list) {
      if (it.kind !== 'tool') continue
      if (AGENT_TOOLS.has(it.name) || (top && it.name === CODEX_SPAWN)) {
        if (seen.has(it.toolUseId) || !it.toolUseId) continue
        seen.add(it.toolUseId)
        const thread = threads?.get(it.toolUseId) ?? null
        const run = it.name === CODEX_SPAWN ? codexRunOf(it) : runOf(it, thread, facts, depth, parentKey)
        out.byKey.set(run.key, run)
        out.order.push(run.key)
        if (parentKey) out.byKey.get(parentKey)?.children.push(run.key)
        for (const id of run.noticeIds) out.linked.set(id, run.key)
        if (run.status === 'running') {
          out.runningAgents++
          if (!run.background && top) out.foreground = true
        }
        if (thread && depth < MAX_DEPTH) walk(thread.items, depth + 1, run.key, false)
      } else if (top && SHELL_TOOLS.has(it.name)) {
        const sh = shellOf(it, facts)
        if (sh) {
          out.shells.push(sh)
          if (sh.status === 'running') out.runningShells++
        } else if (!it.result) out.foreground = true
      }
    }
  }
  walk(items, 1, undefined, true)
  // A run still "running" under a parent that ended cannot outlive it in the interactive CLI.
  for (const run of out.byKey.values()) {
    if (run.status !== 'running' || !run.parentKey) continue
    const parent = out.byKey.get(run.parentKey)
    if (parent && parent.status !== 'running' && run.thread?.running !== true) {
      run.status = 'done'
      out.runningAgents--
    }
  }
  return out
}

/** The runs of one assistant message launched together, as the group header sums them up. */
export function groupSummary(runs: readonly AgentRun[], now: number): { label: string; running: number; elapsedMs: number | null } {
  const running = runs.filter((r) => r.status === 'running').length
  const starts = runs.map((r) => r.startedAt).filter((x): x is number => x !== null)
  const start = starts.length ? Math.min(...starts) : null
  const ends = runs.map((r) => (r.status === 'running' ? now : r.endedAt)).filter((x): x is number => x !== null)
  const end = ends.length ? Math.max(...ends) : null
  const parts = [`${runs.length} agents`]
  if (running) parts.push(`${running} running`)
  else {
    const failed = runs.filter((r) => r.status === 'error' || r.status === 'stopped').length
    parts.push(failed ? `${failed} failed` : 'all done')
  }
  return { label: parts.join(' · '), running, elapsedMs: start !== null && end !== null ? Math.max(0, end - start) : null }
}

/** T3-style elapsed: `45s`, `3m 05s`, `1h 02m`. */
export function formatElapsed(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m}m ${String(sec % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** Elapsed time of a run: live while running. */
export function runElapsed(r: { startedAt: number | null; endedAt: number | null; status: RunStatus; usage?: TaskUsage }, now: number): number | null {
  if (r.status !== 'running' && r.usage?.durationMs !== undefined) return r.usage.durationMs
  if (r.startedAt === null) return null
  const end = r.status === 'running' ? now : r.endedAt
  return end === null ? null : Math.max(0, end - r.startedAt)
}

/** The path from the top to `key` (keys, top first). */
export function runPath(runs: AgentRuns, key: string): string[] {
  const path: string[] = []
  let k: string | undefined = key
  const guard = new Set<string>()
  while (k && !guard.has(k)) {
    guard.add(k)
    path.unshift(k)
    k = runs.byKey.get(k)?.parentKey
  }
  return path
}

/** The runs of the strip: running first (top-level order), then the rest, newest first. */
export function stripRuns(runs: AgentRuns): AgentRun[] {
  const all = runs.order.map((k) => runs.byKey.get(k)!).filter(Boolean)
  return all.filter((r) => r.status === 'running')
}
