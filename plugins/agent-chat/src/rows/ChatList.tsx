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
import { TimeGap, TurnFoot, TurnFold } from './TurnFold'
import { RevealContext } from './reveal'
import { TasksContext } from '../cards/Tasks'
import { taskModel } from '../cards/taskModel'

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
  if (r.kind === 'fold') return <TurnFold turn={r.turn} open={r.open} cwd={cwd} />
  if (r.kind === 'foot') return <TurnFoot turn={r.turn} />
  if (r.kind === 'gap') return <TimeGap at={r.at} />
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
  /** Rows computed by the caller (the main timeline's turns, `nav/timeline.ts`); default: `groupItems(items)`. */
  rows?: ChatRow[]
  /** Scrolling and layout for find / minimap (virtualized lists only). */
  api?: MutableRefObject<ChatListApi | null>
  /** Open the collapsed rows that hold this item (find in thread). */
  reveal?: string | null
}

/** Imperative access to a virtualized list. */
export interface ChatListApi {
  /** Scroll so row `index` is in view (`center`: in the middle; `start`: near the top). */
  scrollToRow(index: number, block?: 'center' | 'start'): void
  /** Row tops (list coordinates, measured or estimated) and the total height. */
  layout(): { offs: Float64Array; total: number }
  /** The visible part of the list (list coordinates). */
  viewport(): { top: number; height: number }
  /** The rendered element of a row, if it is rendered. */
  element(id: string): HTMLElement | null
}

export function ChatList(p: ChatListProps) {
  // Grouped on every render, not memoized by `items`: the session's transcript array is mutated in
  // place (appends, tool results), so its identity does not change. Grouping is one O(n) pass;
  // the rows themselves are memoized by item identity.
  const rows = p.rows ?? groupItems(p.items)
  const list =
    !p.scroller || !p.stick ? (
      <>{rows.map((r) => <Row key={r.id} r={r} cwd={p.cwd} />)}</>
    ) : (
      <VirtualList rows={rows} cwd={p.cwd} scroller={p.scroller} stick={p.stick} onStickChange={p.onStickChange} api={p.api} />
    )
  // A subagent's thread / view: its own task list (the main timeline provides one from ChatScroll).
  const withTasks = p.rows ? list : <TasksContext.Provider value={taskModel(p.items)}>{list}</TasksContext.Provider>
  return p.reveal !== undefined ? <RevealContext.Provider value={p.reveal}>{withTasks}</RevealContext.Provider> : withTasks
}

interface Anchor {
  id: string
  /** Row top relative to the scroller's top edge (px). */
  offset: number
}

function VirtualList(p: {
  rows: ChatRow[]
  cwd: string
  scroller: RefObject<HTMLDivElement | null>
  stick: MutableRefObject<boolean>
  onStickChange?: (b: boolean) => void
  api?: MutableRefObject<ChatListApi | null>
}) {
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
  /** Scroll position after the last scroll event / own scroll (to tell the user's moves apart). */
  const prev = useRef({ top: 0, height: 0 })
  const onStickChange = useRef(p.onStickChange)
  onStickChange.current = p.onStickChange
  const virtual = rows.length > VIRTUAL_MIN

  /** Put the view back: at the bottom when sticking, else the anchor row at its offset. */
  const settle = useCallback(() => {
    const el = scroller.current
    if (!el) return
    if (stick.current) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 1) el.scrollTop = el.scrollHeight
    } else {
      const a = anchor.current
      const row = a ? elems.get(a.id) : null
      if (!a || !row) return
      const d = row.getBoundingClientRect().top - el.getBoundingClientRect().top - a.offset
      if (Math.abs(d) >= 1) el.scrollTop += d
    }
    // Our own moves are not the user's: the scroll event they cause sees no change.
    prev.current = { top: el.scrollTop, height: el.scrollHeight }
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
    const setStick = (on: boolean) => {
      if (on === stick.current) return
      stick.current = on
      onStickChange.current?.(on)
    }
    // Let go of the bottom on the user's own moves up — also a small one inside BOTTOM_SLACK,
    // which the next render would otherwise snap back — judged from input, not from scrollTop
    // (the browser's scroll anchoring and our own corrections move scrollTop too). At the
    // bottom again: stick again, unless the user's last move was up.
    let lastUp = false
    let dragging = false
    prev.current = { top: el.scrollTop, height: el.scrollHeight }
    const onScroll = () => {
      const p0 = prev.current
      // Dragging the scrollbar / touch: a move up while the pointer is down is the user's.
      const dragUp = dragging && el.scrollTop < p0.top - 0.5
      if (dragging && Math.abs(el.scrollTop - p0.top) > 0.5) lastUp = dragUp
      prev.current = { top: el.scrollTop, height: el.scrollHeight }
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK
      // Already following (e.g. Jump to latest) and at the bottom: keep following.
      if (atBottom && stick.current && !dragUp) lastUp = false
      setStick(atBottom && !lastUp)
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
    // A wheel turn up lets go before the (smooth) scroll starts, so no render pulls it back.
    const up = () => {
      lastUp = true
      setStick(false)
    }
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) up()
      else if (e.deltaY > 0) lastUp = false
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home' || (e.key === ' ' && e.shiftKey)) up()
      else if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'End' || e.key === ' ') lastUp = false
    }
    const onDown = () => {
      dragging = true
    }
    const onUp = () => {
      dragging = false
    }
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('keydown', onKey)
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('touchstart', onDown, { passive: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('touchend', onUp)
    const size = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      viewH.current = el.clientHeight
      settle()
      rerender()
    }) : null
    size?.observe(el)
    viewH.current = el.clientHeight
    return () => {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('touchstart', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('touchend', onUp)
      size?.disconnect()
      if (frame.current) cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [scroller, stick, settle])

  // After every render: rows came, went or were prepended.
  useLayoutEffect(settle)

  const rowsRef = useRef(rows)
  rowsRef.current = rows
  if (p.api) {
    p.api.current = {
      layout: () => {
        const rs = rowsRef.current
        const offs = new Float64Array(rs.length + 1)
        for (let i = 0; i < rs.length; i++) offs[i + 1] = offs[i] + (heights.get(rs[i].id) ?? EST_ROW)
        return { offs, total: offs[rs.length] }
      },
      element: (id) => elems.get(id) ?? null,
      viewport: () => {
        const el = scroller.current
        const box = list.current
        if (!el || !box) return { top: 0, height: 0 }
        return { top: el.getBoundingClientRect().top - box.getBoundingClientRect().top, height: el.clientHeight }
      },
      scrollToRow: (index, block = 'center') => {
        const rs = rowsRef.current
        const r = rs[Math.max(0, Math.min(index, rs.length - 1))]
        const el = scroller.current
        if (!r || !el) return
        const h = heights.get(r.id) ?? EST_ROW
        const vh = el.clientHeight
        // The anchor mechanism puts the row there (rendering it first when it is virtualized away).
        const offset = block === 'start' ? Math.min(48, vh / 4) : Math.max(16, (vh - Math.min(h, vh * 0.8)) / 2)
        if (stick.current) {
          stick.current = false
          onStickChange.current?.(false)
        }
        anchor.current = { id: r.id, offset }
        if (elems.has(r.id)) settle()
        rerender()
      },
    }
  }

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
