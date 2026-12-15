/**
 * Find in thread: matches over the transcript's items (not the DOM, which only holds the rows near
 * the viewport). One match per occurrence; the view scrolls to the item's row, opens what hides
 * it, then highlights the occurrences on screen. Pure (unit-tested in `test/timeline.test.ts`).
 */
import { toolSummary, type ChatItem } from '../transcript.ts'

/** Tool output searched per call (long outputs are cut on screen anyway). */
const MAX_RESULT = 20_000

/** The searchable text of an item (what its row shows, collapsed or expanded). */
export function searchText(it: ChatItem, cwd?: string): string {
  switch (it.kind) {
    case 'user':
    case 'assistant':
    case 'thinking':
    case 'memory':
      return it.text
    case 'command':
      return `${it.name} ${it.args}\n${it.output}`
    case 'notice':
      return it.detail ? `${it.text}\n${it.detail}` : it.text
    case 'task':
      return `${it.summary}\n${it.result ?? ''}`
    case 'peer':
      return `${it.from}\n${it.text}`
    case 'shell':
      return `${it.command}\n${it.stdout}\n${it.stderr}`
    case 'tool': {
      const cmd = typeof it.input.command === 'string' ? it.input.command : ''
      const out = it.result ? it.result.text.slice(0, MAX_RESULT) : ''
      return `${it.name} ${toolSummary(it.name, it.input, cwd)}\n${cmd}\n${out}`
    }
  }
}

export interface FindMatch {
  itemId: string
  /** Index of the item. */
  index: number
  /** The occurrence within the item's text (0-based). */
  occurrence: number
}

/** Occurrences of `needle` in `hay` (case-insensitive, literal). */
export function countOccurrences(hay: string, needle: string): number {
  if (!needle) return 0
  const h = hay.toLowerCase()
  const n = needle.toLowerCase()
  let c = 0
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + n.length)) c++
  return c
}

/** All matches of `query` in `items`, in order. At most `limit`. */
export function findMatches(items: readonly ChatItem[], query: string, o: { cwd?: string; limit?: number } = {}): FindMatch[] {
  const q = query.trim()
  if (q.length < 1) return []
  const limit = o.limit ?? 2000
  const out: FindMatch[] = []
  for (let i = 0; i < items.length && out.length < limit; i++) {
    const it = items[i]
    const n = countOccurrences(searchText(it, o.cwd), q)
    for (let k = 0; k < n && out.length < limit; k++) out.push({ itemId: it.id, index: i, occurrence: k })
  }
  return out
}

/** The match to go to after `cur` (wraps). */
export function stepMatch(count: number, cur: number, dir: 1 | -1): number {
  if (count === 0) return -1
  if (cur < 0) return dir === 1 ? 0 : count - 1
  return (cur + dir + count) % count
}

/** The match nearest after item index `from` (for "start where I am"). */
export function firstMatchFrom(matches: readonly FindMatch[], from: number): number {
  const i = matches.findIndex((m) => m.index >= from)
  return i >= 0 ? i : matches.length ? 0 : -1
}
