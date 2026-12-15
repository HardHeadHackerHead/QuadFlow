/**
 * Claude Code's task list (TaskCreate / TaskUpdate / TaskList / TaskGet, which replace TodoWrite
 * on most models): the list's state after each call, replayed from the transcript. Pure
 * (unit-tested in `test/timeline.test.ts`).
 *
 * Inputs as Claude Code sends them: TaskCreate `{ subject, description, activeForm? }`,
 * TaskUpdate `{ taskId, status?, subject?, description?, activeForm?, owner?, addBlockedBy? }`
 * (`status: "deleted"` removes it). The created task's id comes from the result
 * (`toolUseResult.task.id`, else "Task #3 created" in its text, else the next number). TaskList's
 * result (`toolUseResult.tasks`) is taken as the truth when present.
 */
import type { ChatItem } from '../transcript.ts'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'])

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export interface TaskEntry {
  id: string
  subject: string
  status: TaskStatus
  activeForm?: string
  owner?: string
  blockedBy?: string[]
}

const s = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const status = (v: unknown): TaskStatus | 'deleted' | null => {
  const x = s(v)
  return x === 'pending' || x === 'in_progress' || x === 'completed' || x === 'deleted' ? x : null
}

/** What one call did, for its compact row. */
export interface TaskChange {
  kind: 'create' | 'update' | 'list' | 'get'
  id?: string
  subject?: string
  status?: TaskStatus | 'deleted'
}

export function taskChange(t: ToolItem, list?: readonly TaskEntry[]): TaskChange {
  const i = t.input
  switch (t.name) {
    case 'TaskCreate': {
      const id = t.result?.task?.id ?? /#(\d+)/.exec(t.result?.text ?? '')?.[1]
      return { kind: 'create', id, subject: s(i.subject) || t.result?.task?.subject }
    }
    case 'TaskUpdate': {
      const id = s(i.taskId) || s(i.id)
      const st = status(i.status)
      return { kind: 'update', id, status: st ?? undefined, subject: s(i.subject) || list?.find((x) => x.id === id)?.subject }
    }
    case 'TaskGet':
      return { kind: 'get', id: s(i.taskId) || s(i.id) }
    default:
      return { kind: 'list' }
  }
}

export interface TaskModel {
  /** The list after each task call (by item id). */
  after: Map<string, TaskEntry[]>
  /** The last task call: it shows the whole list as a card. */
  latestId: string | null
  /** The last TodoWrite: it shows the full todo card; earlier ones are compact. */
  latestTodoId: string | null
}

/** Replay every task call of `items`. */
export function taskModel(items: readonly ChatItem[]): TaskModel {
  const tasks = new Map<string, TaskEntry>()
  const after = new Map<string, TaskEntry[]>()
  let latestId: string | null = null
  let latestTodoId: string | null = null
  let next = 1
  for (const it of items) {
    if (it.kind !== 'tool') continue
    if (it.name === 'TodoWrite') {
      latestTodoId = it.id
      continue
    }
    if (!TASK_TOOLS.has(it.name)) continue
    if (it.name === 'TaskGet') continue
    if (it.result?.isError) {
      after.set(it.id, [...tasks.values()])
      continue
    }
    latestId = it.id
    const c = taskChange(it)
    if (it.name === 'TaskCreate') {
      const id = c.id ?? String(next)
      tasks.set(id, { id, subject: c.subject || `Task ${id}`, status: 'pending', activeForm: s(it.input.activeForm) || undefined })
      const n = Number(id)
      if (Number.isFinite(n)) next = Math.max(next, n + 1)
    } else if (it.name === 'TaskUpdate' && c.id) {
      const cur = tasks.get(c.id) ?? { id: c.id, subject: c.subject || `Task ${c.id}`, status: 'pending' as TaskStatus }
      if (c.status === 'deleted') tasks.delete(c.id)
      else {
        const u: TaskEntry = { ...cur }
        if (c.status) u.status = c.status
        if (s(it.input.subject)) u.subject = s(it.input.subject)
        if (s(it.input.activeForm)) u.activeForm = s(it.input.activeForm)
        if (s(it.input.owner)) u.owner = s(it.input.owner)
        tasks.set(c.id, u)
      }
    } else if (it.name === 'TaskList' && it.result?.tasks) {
      const prev = new Map(tasks)
      tasks.clear()
      for (const r of it.result.tasks) {
        const old = prev.get(r.id)
        const st = status(r.status)
        tasks.set(r.id, {
          id: r.id,
          subject: r.subject || old?.subject || `Task ${r.id}`,
          status: st && st !== 'deleted' ? st : (old?.status ?? 'pending'),
          activeForm: r.activeForm ?? old?.activeForm,
          owner: r.owner ?? old?.owner,
          blockedBy: r.blockedBy ?? old?.blockedBy,
        })
      }
    }
    after.set(it.id, [...tasks.values()].sort((a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id)))
  }
  return { after, latestId, latestTodoId }
}

export const EMPTY_TASKS: TaskModel = { after: new Map(), latestId: null, latestTodoId: null }
