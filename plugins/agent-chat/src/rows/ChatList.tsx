/**
 * The transcript items as rows: consecutive tool calls grouped into "work" rows.
 *
 * With a `scroller` (the chat's scroll container) the list is virtualized: only the rows near the
 * viewport are rendered, the rest are spacers sized by measured heights (ResizeObserver; rows not
 * measured yet count as `EST_ROW`). It also owns scrolling:
 *  - stick to the bottom while the bottom is in view (`stick`);
 *  - otherwise keep the first visible row where it is on screen ("anchor") through anything that
 *    changes the height above it — rows growing, older history prepended, images loading.
 * Without a `scroller` (subagent threads) every row is rendered.
 */
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import type { ChatItem } from '../parse'
import { groupItems, type ChatRow } from './group'
import { Item } from './Item'
import { Work } from './Work'
import { AgentGroup } from '../subagents/AgentGroup'

/** Assumed height of a row not measured yet (px). */
const EST_ROW = 90
/** Rendered beyond the viewport, each side (px). */
const OVERSCAN = 1200
/** Fewer rows than this are all rendered (still measured and anchored). */
const VIRTUAL_MIN = 60
/** Within this distance of the bottom counts as "at the bottom" (px). */
export const BOTTOM_SLACK = 40

function Row({ r, cwd }: { r: ChatRow; cwd: string }) {
  if (r.kind === 'agents') return <AgentGroup tools={r.tools} cwd={cwd} />
  return r.kind === 'work' ? <Work items={r.items} tools={r.tools} cwd={cwd} /> : <Item item={r.item} cwd={cwd} />
}

export interface ChatListProps {
  items: ChatItem[]
  cwd: string
  /** The scroll container: enables virtualization and scroll management. */
  scroller?: RefObject<HTMLDivElement | null>
  /** Follow the bottom (shared with the view: "jump to latest" sets it). */
  stick?: MutableRefObject<boolean>
  /** Called when the bottom comes into / goes out of view. */
  onStickChange?: (atBottom: boolean) => void
}

export function ChatList(p: ChatListProps) {
  // Grouped on every render, not memoized by `items`: the session's transcript array is mutated in
  // place (appends, tool results), so its identity does not change. Grouping is one O(n) pass;
  // the rows themselves are memoized by item identity.
  const rows = groupItems(p.items)
  if (!p.scroller || !p.stick) return <>{rows.map((r) => <Row key={r.id} r={r} cwd={p.cwd} />)}</>
  return <VirtualList rows={rows} cwd={p.cwd} scroller={p.scroller} stick={p.stick} onStickChange={p.onStickChange} />
}

interface Anchor {
  id: string
  /** Row top relative to the scroller's top edge (px). */
  offset: number
}

function VirtualList(p: { rows: ChatRow[]; cwd: string; scroller: RefObject<HTMLDivElement | null>; stick: MutableRefObject<boolean>; onStickChange?: (b: boolean) => void }) {
  const { rows, cwd, scroller, stick } = p
  const heights = useRef(new Map<string, number>()).current
  const elems = useRef(new Map<string, HTMLElement>()).current
  const refFns = useRef(new Map<string, (el: HTMLElement | null) => void>()).current
  const anchor = useRef<Anchor | null>(null)
  const viewH = useRef(800)
  const lastTop = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const frame = useRef(0)
  const onStickChange = useRef(p.onStickChange)
  onStickChange.current = p.onStickChange
  const virtual = rows.length > VIRTUAL_MIN

  /** Put the view back: at the bottom when sticking, else the anchor row at its offset. */
  const settle = useCallback(() => {
    const el = scroller.current
    if (!el) return
    if (stick.current) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 1) el.scrollTop = el.scrollHeight
      return
    }
    const a = anchor.current
    const row = a ? elems.get(a.id) : null
    if (!a || !row) return
    const d = row.getBoundingClientRect().top - el.getBoundingClientRect().top - a.offset
    if (Math.abs(d) >= 1) el.scrollTop += d
  }, [scroller, stick, elems])

  const ro = useRef<ResizeObserver | null>(null)
  if (!ro.current && typeof ResizeObserver !== 'undefined') {
    ro.current = new ResizeObserver((entries) => {
      let changed = false
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.row
        if (!id) continue
        const h = e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).getBoundingClientRect().height
        if (Math.abs((heights.get(id) ?? -1) - h) > 0.5) {
          heights.set(id, h)
          changed = true
        }
      }
      if (!changed) return
      settle()
      rerender()
    })
  }
  useEffect(() => () => ro.current?.disconnect(), [])

  const refFor = (id: string) => {
    let f = refFns.get(id)
    if (!f) {
      f = (el) => {
        const old = elems.get(id)
        if (old && old !== el) {
          ro.current?.unobserve(old)
          elems.delete(id)
        }
        if (el) {
          el.dataset.row = id
          elems.set(id, el)
          ro.current?.observe(el)
        }
      }
      refFns.set(id, f)
    }
    return f
  }

  // Scroll: track stick and the anchor; re-window (once per frame) when virtualized.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onScroll = () => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK
      if (atBottom !== stick.current) {
        stick.current = atBottom
        onStickChange.current?.(atBottom)
      }
      viewH.current = el.clientHeight
      const top = el.getBoundingClientRect().top
      anchor.current = null
      const box = list.current
      if (box) {
        lastTop.current = top - box.getBoundingClientRect().top
        for (const child of Array.from(box.children) as HTMLElement[]) {
          const id = child.dataset.row
          if (!id) continue
          const r = child.getBoundingClientRect()
          if (r.bottom > top) {
            anchor.current = { id, offset: r.top - top }
            break
          }
        }
      }
      if (!frame.current) {
        frame.current = requestAnimationFrame(() => {
          frame.current = 0
          rerender()
        })
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    const size = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      viewH.current = el.clientHeight
      settle()
      rerender()
    }) : null
    size?.observe(el)
    viewH.current = el.clientHeight
    return () => {
      el.removeEventListener('scroll', onScroll)
      size?.disconnect()
      if (frame.current) cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [scroller, stick, settle])

  // After every render: rows came, went or were prepended.
  useLayoutEffect(settle)

  // Forget rows that are gone (a new session, regrouped work rows).
  useEffect(() => {
    if (heights.size < rows.length * 2 + 200) return
    const live = new Set(rows.map((r) => r.id))
    for (const id of heights.keys()) if (!live.has(id)) heights.delete(id)
    for (const id of refFns.keys()) if (!live.has(id) && !elems.has(id)) refFns.delete(id)
  })

  let start = 0
  let end = rows.length
  let padTop = 0
  let padBottom = 0
  if (virtual) {
    const n = rows.length
    const offs = new Float64Array(n + 1)
    let anchorIndex = -1
    const a = anchor.current
    for (let i = 0; i < n; i++) {
      const id = rows[i].id
      if (a && id === a.id) anchorIndex = i
      offs[i + 1] = offs[i] + (heights.get(id) ?? EST_ROW)
    }
    const total = offs[n]
    const vh = viewH.current
    // Where the viewport is, in list coordinates.
    const top = stick.current ? total - vh : a && anchorIndex >= 0 ? offs[anchorIndex] - a.offset : lastTop.current
    while (start < n && offs[start + 1] < top - OVERSCAN) start++
    end = start
    while (end < n && offs[end] < top + vh + OVERSCAN) end++
    // Always render the anchor row, so the position can be restored.
    if (!stick.current && anchorIndex >= 0) {
      start = Math.min(start, anchorIndex)
      end = Math.max(end, anchorIndex + 1)
    }
    padTop = offs[start]
    padBottom = total - offs[end]
  }

  const out: ReactNode[] = []
  for (let i = start; i < end; i++) {
    const r = rows[i]
    out.push(
      <div key={r.id} ref={refFor(r.id)} className="qf-ac__vrow">
        <Row r={r} cwd={cwd} />
      </div>,
    )
  }
  return (
    <div className="qf-ac__vlist" ref={list}>
      {padTop > 0 && <div className="qf-ac__vpad" style={{ height: padTop }} />}
      {out}
      {padBottom > 0 && <div className="qf-ac__vpad" style={{ height: padBottom }} />}
    </div>
  )
}

/** Scroll `scroller` to the bottom and stick there. */
export function scrollToBottom(scroller: HTMLDivElement | null, stick: MutableRefObject<boolean>) {
  stick.current = true
  if (scroller) scroller.scrollTop = scroller.scrollHeight
}
