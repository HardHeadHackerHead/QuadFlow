/**
 * The main timeline's rows: the turns (`turns.ts`) with their folds, footers and time gaps, each
 * segment grouped by `rows/group.ts`. Pure and DOM-free (unit-tested in `test/timeline.test.ts`).
 *
 *   prompt
 *   ▸ Worked for 2m 13s · 4 files +45 −12      ← fold (collapsed: hides the work)
 *     [work rows …]                             ← only while open
 *   [kept rows: plans, questions, shown pages, mid-turn messages]  ← while collapsed
 *   final answer
 */
import type { ChatItem } from '../transcript.ts'
import { groupItems, type ChatRow } from '../rows/group.ts'
import { foldable, keepVisible, type Turn } from './turns.ts'

/** A gap this long between turns gets a time separator. */
export const GAP_MS = 45 * 60 * 1000

export interface TimelineOptions {
  /** Is the turn's fold open? */
  isOpen: (t: Turn) => boolean
  /** More items to keep in view in a collapsed fold (the latest task list). */
  keep?: (it: ChatItem) => boolean
  gapMs?: number
}

const ms = (at: string | null | undefined): number | null => {
  if (!at) return null
  const t = Date.parse(at)
  return Number.isFinite(t) ? t : null
}

/** Rows for the whole timeline. */
export function timelineRows(items: ChatItem[], turns: readonly Turn[], o: TimelineOptions): ChatRow[] {
  const rows: ChatRow[] = []
  const gap = o.gapMs ?? GAP_MS
  let prevAt: number | null = null
  for (const t of turns) {
    const startAt = t.prompt >= 0 ? ms(items[t.prompt].at) : null
    if (startAt !== null && prevAt !== null && startAt - prevAt >= gap) rows.push({ kind: 'gap', id: `gap:${t.id}`, at: startAt })
    if (!foldable(items, t)) {
      rows.push(...groupItems(items.slice(t.start, t.end)))
      if (t.prompt >= 0 && (t.state === 'interrupted' || (t.state === 'done' && t.durationMs !== null && t.durationMs >= 1000 && t.end - t.start > 1 && t.steps === 0)))
        rows.push({ kind: 'foot', id: `foot:${t.id}`, turn: t })
    } else {
      const open = o.isOpen(t)
      rows.push(...groupItems(items.slice(t.start, t.prompt + 1)))
      rows.push({ kind: 'fold', id: `fold:${t.id}`, turn: t, open })
      const body = items.slice(t.prompt + 1, t.answer)
      if (open) rows.push(...groupItems(body))
      else rows.push(...groupItems(body.filter((it) => keepVisible(it) || !!o.keep?.(it))))
      rows.push(...groupItems(items.slice(t.answer, t.end)))
    }
    for (let i = t.end - 1; i >= t.start; i--) {
      const a = ms(items[i].at)
      if (a !== null) {
        prevAt = a
        break
      }
    }
  }
  return rows
}

/** Ids of the items a row shows (for find / minimap: which row holds an item). */
export function rowItemIds(r: ChatRow): string[] {
  switch (r.kind) {
    case 'item':
      return [r.item.id]
    case 'work':
      return r.items.map((i) => i.id)
    case 'agents':
      return r.tools.map((i) => i.id)
    default:
      return []
  }
}

/** Item id → index of the row that shows it. */
export function rowIndexByItem(rows: readonly ChatRow[]): Map<string, number> {
  const m = new Map<string, number>()
  rows.forEach((r, i) => {
    for (const id of rowItemIds(r)) m.set(id, i)
  })
  return m
}

/** "Today 14:05", "Yesterday 09:12", "Mon 3 Nov 09:12", "3 Nov 2025 09:12". */
export function gapLabel(at: number, now = Date.now()): string {
  const d = new Date(at)
  const n = new Date(now)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(n) - day(d)) / 86_400_000)
  if (diff === 0) return `Today ${time}`
  if (diff === 1) return `Yesterday ${time}`
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`
  const sameYear = d.getFullYear() === n.getFullYear()
  return `${d.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })} ${time}`
}
