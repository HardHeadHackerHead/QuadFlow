/**
 * Find in thread (Ctrl+F while the chat has focus): a floating bar over the top-right of the
 * timeline. Matches come from the transcript (`find.ts`), so rows that are not rendered count too;
 * going to a match opens its turn's fold and the collapsed row that holds it, scrolls its row into
 * view, then highlights the occurrences on screen with the CSS Custom Highlight API (no DOM
 * changes; the current one in a stronger colour).
 */
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { ChatItem } from '../transcript'
import type { ChatListApi } from '../rows/ChatList'
import { findMatches, firstMatchFrom, stepMatch, type FindMatch } from './find'

interface HighlightLike {
  add(r: Range): void
}
type HighlightCtor = new (...ranges: Range[]) => HighlightLike
interface HighlightRegistryLike {
  set(name: string, h: HighlightLike): void
  delete(name: string): void
}
const registry = (): { reg: HighlightRegistryLike; Highlight: HighlightCtor } | null => {
  const reg = (globalThis.CSS as unknown as { highlights?: HighlightRegistryLike } | undefined)?.highlights
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight
  return reg && H ? { reg, Highlight: H } : null
}

const ALL = 'qf-ac-find'
const CURRENT = 'qf-ac-find-current'
const MAX_RANGES = 1500

/** Ranges of `q` (case-insensitive) in the text under `root`. */
function rangesIn(root: Node, q: string, limit = MAX_RANGES): Range[] {
  const out: Range[] = []
  const n = q.toLowerCase()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => ((node.parentElement?.closest('.qf-ac__findbar, .qf-ac__minimap, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)),
  })
  for (let node = walker.nextNode(); node && out.length < limit; node = walker.nextNode()) {
    const text = (node.nodeValue ?? '').toLowerCase()
    for (let i = text.indexOf(n); i >= 0 && out.length < limit; i = text.indexOf(n, i + n.length)) {
      const r = document.createRange()
      r.setStart(node, i)
      r.setEnd(node, i + n.length)
      out.push(r)
    }
  }
  return out
}

export function clearFindHighlights() {
  const h = registry()
  h?.reg.delete(ALL)
  h?.reg.delete(CURRENT)
}

export interface FindBarProps {
  items: ChatItem[]
  cwd: string
  api: MutableRefObject<ChatListApi | null>
  scroller: RefObject<HTMLDivElement | null>
  /** Row index of an item; makes it shown first (opens its fold) when needed. -1: no row. */
  rowFor: (itemIndex: number) => number
  /** Row id of a row index (to find the row element). */
  rowId: (rowIndex: number) => string | null
  /** Open the fold that hides item `itemIndex`. True when one was opened. */
  showItem: (itemIndex: number) => boolean
  setReveal: (itemId: string | null) => void
  /** Item index of the first row in view. */
  firstVisibleItem: () => number
  hasEarlier: boolean
  loadAll: () => Promise<void>
  /** Bumped when the rows change (re-highlight). */
  rev: number
  onClose: () => void
  /** Focus the input again (Ctrl+F while open). */
  focusKey: number
}

export function FindBar(p: FindBarProps) {
  const [query, setQuery] = useState('')
  const [cur, setCur] = useState(-1)
  const [loading, setLoading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const matches = useMemo<FindMatch[]>(() => (query.trim() ? findMatches(p.items, query, { cwd: p.cwd }) : []), [p.items, p.items.length, query, p.cwd, p.rev])
  const props = useRef(p)
  props.current = p

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [p.focusKey])

  // A new query: start at the first match at or after what is in view.
  useEffect(() => {
    setCur(matches.length ? firstMatchFrom(matches, props.current.firstVisibleItem()) : -1)
  }, [query])
  useEffect(() => {
    if (cur >= matches.length) setCur(matches.length ? matches.length - 1 : -1)
  }, [matches.length, cur])

  const m = cur >= 0 ? matches[cur] : null
  const went = useRef<string | null>(null)
  // Go to the match (once): show its fold / row, scroll; the highlight effect below paints it.
  useEffect(() => {
    const { setReveal, showItem, rowFor, api } = props.current
    if (!m) {
      setReveal(null)
      went.current = null
      return
    }
    const key = `${m.itemId}:${m.occurrence}:${query}`
    if (went.current === key) return
    setReveal(m.itemId)
    if (showItem(m.index)) return // its fold opens: this runs again with the new rows
    went.current = key
    const row = rowFor(m.index)
    if (row >= 0) api.current?.scrollToRow(row, 'center')
  }, [m?.itemId, m?.occurrence, query, p.rev])

  // Highlight what is on screen, again whenever the DOM changes (rows render as you scroll).
  useEffect(() => {
    const h = registry()
    const root = p.scroller.current
    if (!h || !root) return
    const q = query.trim()
    if (!q) {
      clearFindHighlights()
      return
    }
    let frame = 0
    let scrolledTo: string | null = null
    const paint = () => {
      frame = 0
      const all = rangesIn(root, q)
      h.reg.set(ALL, new h.Highlight(...all))
      const cm = cur >= 0 ? matches[cur] : null
      if (!cm) {
        h.reg.delete(CURRENT)
        return
      }
      const { rowFor, rowId, api } = props.current
      const ri = rowFor(cm.index)
      const id = ri >= 0 ? rowId(ri) : null
      const el = id ? api.current?.element(id) : null
      if (!el) {
        h.reg.delete(CURRENT)
        return
      }
      // The occurrence among the earlier matches in the same row.
      let k = 0
      for (let i = cur - 1; i >= 0 && rowFor(matches[i].index) === ri; i--) k++
      const inRow = rangesIn(el, q, k + 1)
      const r = inRow[Math.min(k, inRow.length - 1)]
      if (!r) {
        h.reg.delete(CURRENT)
        return
      }
      h.reg.set(CURRENT, new h.Highlight(r))
      // A long row: bring the occurrence itself into view (once per match).
      const key = `${cur}:${cm.itemId}`
      if (scrolledTo !== key) {
        scrolledTo = key
        const rb = r.getBoundingClientRect()
        const sb = root.getBoundingClientRect()
        if (rb.top < sb.top + 40 || rb.bottom > sb.bottom - 40) root.scrollTop += rb.top - sb.top - root.clientHeight / 2
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint)
    }
    schedule()
    const mo = new MutationObserver(schedule)
    mo.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      mo.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [query, cur, matches, p.scroller])

  useEffect(
    () => () => {
      clearFindHighlights()
      props.current.setReveal(null)
    },
    [],
  )

  const step = (dir: 1 | -1) => setCur((c) => stepMatch(matches.length, c, dir))
  const loadAll = async () => {
    setLoading(true)
    try {
      await p.loadAll()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="qf-ac__findbar" role="search" data-testid="agent-chat-find">
      <svg className="qf-ac__findicon" viewBox="0 0 16 16" width="13" height="13" aria-hidden>
        <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <input
        ref={input}
        className="qf-ac__findinput"
        value={query}
        placeholder="Find in conversation"
        aria-label="Find in conversation"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            p.onClose()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            step(1)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            step(-1)
          }
        }}
      />
      <span className={`qf-ac__findcount${query.trim() && matches.length === 0 ? ' qf-ac__findcount--none' : ''}`} aria-live="polite">
        {query.trim() ? (matches.length ? `${cur + 1} / ${matches.length}${matches.length >= 2000 ? '+' : ''}` : 'No results') : ''}
      </span>
      {p.hasEarlier && query.trim() && (
        <button className="qf-ac__findmore" onClick={() => void loadAll()} disabled={loading} title="Load the older part of the session and search it too">
          {loading ? 'Loading…' : 'Search older'}
        </button>
      )}
      <button className="qf-ac__findbtn" onClick={() => step(-1)} disabled={!matches.length} title="Previous (Shift+Enter)" aria-label="Previous match">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button className="qf-ac__findbtn" onClick={() => step(1)} disabled={!matches.length} title="Next (Enter)" aria-label="Next match">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button className="qf-ac__findbtn" onClick={p.onClose} title="Close (Esc)" aria-label="Close find">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}
