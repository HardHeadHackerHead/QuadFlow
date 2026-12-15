/**
 * Pure logic of the History tile (src/plugins/core/HistoryPanel.tsx): session names, live
 * states, grouping and filtering. No stores, no IPC — unit-tested in scripts/unit/history.test.ts.
 */

/** What a terminal running the session is doing right now; `closed` = no terminal. */
export type LiveState = 'attention' | 'running' | 'idle' | 'ended' | 'closed'

export interface TerminalFlags {
  needsAttention?: boolean
  isIdle?: boolean
  hasExited?: boolean
}

export function liveState(t: TerminalFlags | null | undefined): LiveState {
  if (!t) return 'closed'
  if (t.hasExited) return 'ended'
  if (t.needsAttention) return 'attention'
  if (t.isIdle) return 'idle'
  return 'running'
}

export const LIVE_LABEL: Record<LiveState, string> = {
  attention: 'Needs you',
  running: 'Running',
  idle: 'Open',
  ended: 'Ended',
  closed: '',
}

/** Order inside "Open now": what needs you first. */
const LIVE_RANK: Record<LiveState, number> = { attention: 0, running: 1, idle: 2, ended: 3, closed: 4 }

export interface Preview {
  title: string | null
  firstPrompt: string | null
  empty: boolean
}

export interface NameSources {
  /** Saved title (rename in History or a terminal, or a generated terminal title). */
  saved?: { t: string; s: 'manual' | 'auto' } | null
  /** Title of the open terminal, when it is not a default "Terminal 3". */
  terminalTitle?: string | null
  /** The provider's preview (`sessionInfo` hook). */
  preview?: Preview | null
}

export interface ResolvedName {
  name: string
  /** Where it came from (a tooltip and tests). */
  from: 'rename' | 'terminal' | 'quadflow' | 'agent' | 'prompt' | 'none'
}

/** Your rename, then the open terminal's title, a saved generated title, the agent's title, the first prompt. */
export function resolveName(n: NameSources): ResolvedName {
  if (n.saved?.s === 'manual') return { name: n.saved.t, from: 'rename' }
  if (n.terminalTitle?.trim()) return { name: n.terminalTitle.trim(), from: 'terminal' }
  if (n.saved?.t) return { name: n.saved.t, from: 'quadflow' }
  if (n.preview?.title) return { name: n.preview.title, from: 'agent' }
  if (n.preview?.firstPrompt) return { name: n.preview.firstPrompt, from: 'prompt' }
  return { name: 'Untitled session', from: 'none' }
}

export interface HistoryRow {
  key: string
  providerId: string
  sessionId: string
  cwd: string | null
  modifiedAt: number
  sizeBytes: number
  live: LiveState
  terminalId: string | null
  name: ResolvedName
  /** Shown under the name: the first prompt, when it is not already the name. */
  subtitle: string | null
  /** `true` once the preview is known to be empty (never for open sessions). */
  empty: boolean
  /** The preview has not been read yet. */
  pending: boolean
}

export interface RowGroup {
  id: string
  label: string
  rows: HistoryRow[]
}

const DAY = 86_400_000

function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** "Open now" (any live terminal), then Today / Yesterday / This week / This month / Older. */
export function groupRows(rows: HistoryRow[], now: number): RowGroup[] {
  const today = startOfDay(now)
  const buckets: { id: string; label: string; from: number }[] = [
    { id: 'today', label: 'Today', from: today },
    { id: 'yesterday', label: 'Yesterday', from: today - DAY },
    { id: 'week', label: 'This week', from: today - 6 * DAY },
    { id: 'month', label: 'This month', from: today - 29 * DAY },
    { id: 'older', label: 'Older', from: -Infinity },
  ]
  const open = rows.filter((r) => r.live !== 'closed').sort((a, b) => LIVE_RANK[a.live] - LIVE_RANK[b.live] || b.modifiedAt - a.modifiedAt)
  const groups: RowGroup[] = open.length ? [{ id: 'open', label: 'Open now', rows: open }] : []
  const closed = rows.filter((r) => r.live === 'closed').sort((a, b) => b.modifiedAt - a.modifiedAt)
  // `closed` is newest first and the buckets go from newest to oldest: each row lands in the first one it fits.
  let i = 0
  for (const b of buckets) {
    const start = i
    while (i < closed.length && closed[i].modifiedAt >= b.from) i++
    if (i > start) groups.push({ id: b.id, label: b.label, rows: closed.slice(start, i) })
  }
  return groups
}

/** Case-insensitive match on the name, the first prompt and the session id; every word must match. */
export function matchesQuery(r: HistoryRow, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = `${r.name.name} ${r.subtitle ?? ''} ${r.sessionId}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** Rows shown: open sessions always; empty ones only with `showEmpty`; the search applied. */
export function visibleRows(rows: HistoryRow[], o: { query: string; showEmpty: boolean }): HistoryRow[] {
  return rows.filter((r) => (o.showEmpty || r.live !== 'closed' || !r.empty) && matchesQuery(r, o.query))
}

/** `2h ago`, `3d ago`, then a date. */
export function timeAgo(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  return d < 7 ? `${d}d ago` : new Date(t).toLocaleDateString()
}

/** Normalized folder key for comparing a terminal's cwd with a project root. */
export function folderKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** `cwd` is the project root or a folder inside it (agent worktrees count). */
export function inProject(cwd: string | null | undefined, root: string): boolean {
  if (!cwd) return false
  const c = folderKey(cwd)
  const r = folderKey(root)
  return c === r || c.startsWith(`${r}/`)
}
