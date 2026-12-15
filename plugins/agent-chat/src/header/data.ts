/**
 * What the session header shows, from the transcript's `meta` and the agent's activity. Pure
 * (unit-tested in `test/timeline.test.ts`). Every chip is optional: absent data, no chip.
 */
import type { TranscriptMeta } from '../transcript.ts'

export type LiveStatus = 'working' | 'waiting' | 'idle' | 'exited' | 'unknown'

export const STATUS_LABEL: Record<LiveStatus, string> = {
  working: 'Working',
  waiting: 'Needs your input',
  idle: 'Idle',
  exited: 'Exited',
  unknown: '',
}

export function liveStatus(o: { hasSignal: boolean; exited: boolean; working: boolean; prompt: boolean; pending?: boolean }): LiveStatus {
  if (o.exited) return 'exited'
  if (o.prompt) return 'waiting'
  if (o.working) return 'working'
  if (!o.hasSignal) return o.pending ? 'unknown' : 'idle'
  return 'idle'
}

/** "$0.42", "$12.30", "<$0.01". */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01'
  return `$${usd < 100 ? usd.toFixed(2) : Math.round(usd).toLocaleString()}`
}

export interface HeaderChips {
  branch?: string
  pr?: { label: string; url: string; title: string }
  /** "$1.84 · +312 −90" parts. */
  cost?: string
  added?: number
  removed?: number
  statsTitle?: string
}

export function headerChips(meta: TranscriptMeta | undefined): HeaderChips {
  const c: HeaderChips = {}
  if (!meta) return c
  if (meta.gitBranch) c.branch = meta.gitBranch
  if (meta.pr) {
    const repo = meta.pr.repository ? `${meta.pr.repository} ` : ''
    c.pr = { url: meta.pr.url, label: meta.pr.number !== undefined ? `#${meta.pr.number}` : 'PR', title: `${repo}${meta.pr.number !== undefined ? `#${meta.pr.number}` : 'Pull request'} — ${meta.pr.url}` }
  }
  if (meta.costUSD !== undefined && meta.costUSD > 0) c.cost = formatCost(meta.costUSD) + (meta.costUnknown ? '+' : '')
  if (meta.linesAdded) c.added = meta.linesAdded
  if (meta.linesRemoved) c.removed = meta.linesRemoved
  const parts: string[] = []
  if (c.cost) parts.push(`Estimated API cost of this session: ${c.cost}${meta.costUnknown ? ' (a model without a known price is left out)' : ''}`)
  if (c.added || c.removed) parts.push(`Lines changed by Claude: +${c.added ?? 0} −${c.removed ?? 0}`)
  if (parts.length) c.statsTitle = parts.join('\n')
  return c
}

/** `/rename` takes the rest of the line: one line, no control characters, bounded. */
export function renameCommand(name: string): string | null {
  const n = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  return n ? `/rename ${n}` : null
}
