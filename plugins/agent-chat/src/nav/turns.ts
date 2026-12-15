/**
 * Turns: a prompt you typed (or a slash command) and everything the agent did until the next one.
 * Folds ("Worked for 2m 13s · 4 files +45 −12"), the minimap and rewind previews are built on
 * them. Pure and DOM-free (unit-tested in `test/timeline.test.ts`).
 */
import type { ChatItem, DiffHunk, TurnEnd } from '../transcript.ts'
import { isShowTool } from '../show/detect.ts'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export interface FileChange {
  path: string
  added: number
  removed: number
  /** Created by the turn (Write of a new file). */
  created: boolean
}

export interface Turn {
  /** The prompt's item id (`turn:start` for items before the first prompt). */
  id: string
  /** Index of the prompt item (-1: items before the first prompt). */
  prompt: number
  /** Items `[start, end)`; `start` is the prompt itself. */
  start: number
  end: number
  /**
   * First item of the closing answer: the agent's text after its last tool call / thinking (`end`
   * when the turn has none). The fold hides `(prompt, answer)`.
   */
  answer: number
  state: 'running' | 'done' | 'interrupted' | 'stalled'
  /** Recorded (`turn_duration`) or from timestamps; null when unknown. */
  durationMs: number | null
  /** The prompt's time (ms). */
  startAt: number | null
  /** Tool calls in the turn. */
  steps: number
  files: FileChange[]
  added: number
  removed: number
}

/** A pending turn with no activity this long is "stalled", not "working" (no live timer). */
export const STALL_MS = 10 * 60 * 1000

const ms = (at: string | null | undefined): number | null => {
  if (!at) return null
  const t = Date.parse(at)
  return Number.isFinite(t) ? t : null
}

export const isPrompt = (it: ChatItem): boolean => (it.kind === 'user' && !it.queued) || it.kind === 'command'
const isInterrupt = (it: ChatItem) => it.kind === 'notice' && it.tone === 'muted' && /^Interrupted\b/.test(it.text)

const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'apply_patch'])

function countHunks(hunks: DiffHunk[] | undefined): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const h of hunks ?? [])
    for (const l of h.lines) {
      if (l[0] === '+') added++
      else if (l[0] === '-') removed++
    }
  return { added, removed }
}

const lines = (v: unknown) => (typeof v === 'string' && v ? v.replace(/\n$/, '').split('\n').length : 0)

/** The change one tool call made to a file, or null when it edits nothing (or failed). */
export function toolFileChange(t: ToolItem): FileChange | null {
  if (t.result?.isError) return null
  const p = t.input.file_path ?? t.input.notebook_path ?? t.input.path
  if (typeof p !== 'string' || !p) return null
  const patch = t.result?.patch
  if (!patch && !EDITS.has(t.name)) return null
  let c = countHunks(patch)
  if (!patch) {
    // No structured patch (older versions, a call still running): estimate from the input.
    if (t.name === 'Write') c = { added: lines(t.input.content), removed: 0 }
    else if (t.name === 'Edit') c = { added: lines(t.input.new_string), removed: lines(t.input.old_string) }
    else if (t.name === 'MultiEdit' && Array.isArray(t.input.edits))
      for (const e of t.input.edits as Record<string, unknown>[]) {
        c.added += lines(e?.new_string)
        c.removed += lines(e?.old_string)
      }
    else if (t.name === 'NotebookEdit') c = { added: lines(t.input.new_source), removed: 0 }
  }
  const created = t.name === 'Write' && (!patch || (patch[0]?.oldStart ?? 0) === 0) && c.removed === 0
  return { path: p, added: c.added, removed: c.removed, created }
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()

/** Edited files of `items[from, to)`, merged per path in first-edit order. */
export function fileChanges(items: readonly ChatItem[], from = 0, to = items.length): FileChange[] {
  const by = new Map<string, FileChange>()
  for (let i = from; i < to; i++) {
    const it = items[i]
    if (it.kind !== 'tool') continue
    const c = toolFileChange(it)
    if (!c) continue
    const k = norm(c.path)
    const cur = by.get(k)
    if (cur) {
      cur.added += c.added
      cur.removed += c.removed
    } else by.set(k, { ...c })
  }
  return [...by.values()]
}

export interface TurnOptions {
  now?: number
  /** Whether the agent is working right now (terminal view); unknown in the session browser. */
  working?: boolean | null
}

/** Split `items` into turns. */
export function computeTurns(items: readonly ChatItem[], turnEnds: Record<string, TurnEnd> | undefined, o: TurnOptions = {}): Turn[] {
  const starts: number[] = []
  items.forEach((it, i) => {
    if (isPrompt(it)) starts.push(i)
  })
  if (starts[0] !== 0 && items.length > 0) starts.unshift(-1)
  const turns: Turn[] = []
  for (let k = 0; k < starts.length; k++) {
    const p = starts[k]
    const start = Math.max(0, p)
    const end = k + 1 < starts.length ? starts[k + 1] : items.length
    turns.push(buildTurn(items, p, start, end, k === starts.length - 1, turnEnds, o))
  }
  return turns
}

function buildTurn(items: readonly ChatItem[], p: number, start: number, end: number, last: boolean, ends: Record<string, TurnEnd> | undefined, o: TurnOptions): Turn {
  const id = p >= 0 ? items[p].id : 'turn:start'
  // The closing answer: trailing assistant text (and notices between them).
  let answer = end
  while (answer > start + 1 && (items[answer - 1].kind === 'assistant' || (items[answer - 1].kind === 'notice' && !isInterrupt(items[answer - 1])))) answer--
  // Notices only (no text): nothing to keep visible.
  if (!items.slice(answer, end).some((x) => x.kind === 'assistant')) answer = end
  let steps = 0
  let interrupted = false
  let lastAt: number | null = null
  let openTool = false
  for (let i = start; i < end; i++) {
    const it = items[i]
    if (it.kind === 'tool') {
      steps++
      if (!it.result) openTool = true
    }
    if (isInterrupt(it)) interrupted = true
    const t = ms(it.at)
    if (t !== null) lastAt = t
  }
  const files = fileChanges(items, start, end)
  const startAt = p >= 0 ? ms(items[p].at) : null
  const recorded = ends?.[id]
  let state: Turn['state'] = 'done'
  if (interrupted && !recorded) state = 'interrupted'
  else if (last && !recorded && p >= 0) {
    // The agent owes something: the prompt has no reply, or the last thing was a tool / thinking.
    const tail = items[end - 1]
    const owed = tail.kind === 'user' || tail.kind === 'thinking' || tail.kind === 'tool' || openTool
    if (owed) {
      const now = o.now ?? Date.now()
      if (o.working === true) state = 'running'
      else if (o.working === false) state = 'stalled'
      else state = lastAt !== null && now - lastAt < STALL_MS ? 'running' : 'stalled'
    }
  }
  let durationMs: number | null = recorded ? recorded.durationMs : null
  if (durationMs === null && startAt !== null && state !== 'running') {
    const endAt = state === 'interrupted' ? interruptAt(items, start, end) ?? lastAt : lastAt
    if (endAt !== null && endAt >= startAt) durationMs = endAt - startAt
  }
  let added = 0
  let removed = 0
  for (const f of files) {
    added += f.added
    removed += f.removed
  }
  return { id, prompt: p, start, end, answer, state, durationMs, startAt, steps, files, added, removed }
}

function interruptAt(items: readonly ChatItem[], start: number, end: number): number | null {
  for (let i = end - 1; i >= start; i--) if (isInterrupt(items[i])) return ms(items[i].at)
  return null
}

/** "12s", "2m 13s", "1h 05m" (like the dock's elapsed time). */
export function formatDuration(d: number): string {
  const s = Math.max(0, Math.round(d / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** The fold's headline: "Worked for 2m 13s", "Working for 12s", "You stopped after 12s". */
export function turnHeadline(t: Turn, now = Date.now()): string {
  switch (t.state) {
    case 'running':
      return t.startAt !== null ? `Working for ${formatDuration(now - t.startAt)}` : 'Working…'
    case 'interrupted':
      return t.durationMs !== null ? `You stopped after ${formatDuration(t.durationMs)}` : 'You stopped it'
    case 'stalled':
      return 'Stopped without a reply'
    default:
      return t.durationMs !== null ? `Worked for ${formatDuration(t.durationMs)}` : 'Worked'
  }
}

/** "4 files" (the diff counts are rendered separately). */
export const filesLabel = (n: number) => (n === 1 ? '1 file' : `${n} files`)

/**
 * Items the fold keeps in view while collapsed: what was meant for you, not work — messages you
 * sent mid-turn, pages shown with `quadflow show`, plans and questions, errors.
 */
export function keepVisible(it: ChatItem): boolean {
  switch (it.kind) {
    case 'user':
    case 'command':
      return true
    case 'notice':
      return it.tone === 'error'
    case 'tool':
      return isShowTool(it) || it.name === 'ExitPlanMode' || it.name === 'AskUserQuestion'
    default:
      return false
  }
}

/** Does the turn have work to fold (a tool call between the prompt and the answer)? */
export function foldable(items: readonly ChatItem[], t: Turn): boolean {
  if (t.prompt < 0) return false
  for (let i = t.prompt + 1; i < t.answer; i++) if (items[i].kind === 'tool') return true
  return false
}

/** Index of the turn that holds item `index` (binary search over turn starts). */
export function turnOf(turns: readonly Turn[], index: number): number {
  let lo = 0
  let hi = turns.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (index < turns[mid].start) hi = mid - 1
    else if (index >= turns[mid].end) lo = mid + 1
    else return mid
  }
  return -1
}
