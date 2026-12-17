/**
 * Prompt ticks on the timeline's scrollbar: one tick per prompt, placed where its row is in the
 * scrolled content (so it lines up with the scrollbar's thumb, which shows the visible part), the
 * turn you are reading highlighted. Hover a tick for the prompt and the start of its reply; click
 * to jump. It draws no track or band of its own: next to the scrollbar that read as a second
 * scrollbar. Hidden in narrow tiles and short sessions.
 */
import { memo, useEffect, useReducer, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { ChatListApi } from '../rows/ChatList'
import { relativeTime } from '../rows/toolData'
import { currentEntry, fraction, type MinimapEntry } from './minimap'

/** Narrower scroll areas get no minimap (px). */
const MIN_WIDTH = 560
/** Fewer prompts than this: nothing to navigate. */
const MIN_TICKS = 3

export const Minimap = memo(function Minimap(p: {
  entries: MinimapEntry[]
  /** Row index of each entry's prompt (same order), -1 when not shown. */
  rowIndex: number[]
  api: MutableRefObject<ChatListApi | null>
  scroller: RefObject<HTMLDivElement | null>
  /** Bumped when the rows change. */
  rev: number
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const [wide, setWide] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const rail = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = p.scroller.current
    if (!el) return
    let frame = 0
    const onScroll = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          rerender()
        })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setWide(el.clientWidth >= MIN_WIDTH)) : null
    ro?.observe(el)
    setWide(el.clientWidth >= MIN_WIDTH)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro?.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [p.scroller])

  const api = p.api.current
  const shown = p.entries.map((e, i) => ({ e, row: p.rowIndex[i] })).filter((x) => x.row >= 0)
  if (!wide || !api || shown.length < MIN_TICKS) return null
  const { offs } = api.layout()
  const vp = api.viewport()
  const tops = shown.map((x) => offs[x.row] ?? 0)
  const cur = currentEntry(tops, vp.top + vp.height * 0.33)
  // Where the list starts in the scrolled content, and the content's height: a tick sits where the
  // thumb is when its row is at the top of the view.
  const sc = p.scroller.current
  const listTop = sc ? sc.scrollTop - vp.top : 0
  const total = sc ? sc.scrollHeight : api.layout().total
  const at = (top: number) => fraction(listTop + top, total)
  const h = hover !== null ? shown[hover] : null

  return (
    <div className="qf-ac__minimap" ref={rail} aria-label="Prompts in this session" data-testid="agent-chat-minimap">
      <div className="qf-ac__mmtrack">
        {shown.map((x, i) => (
          <button
            key={x.e.turnId}
            className={`qf-ac__mmtick${i === cur ? ' qf-ac__mmtick--cur' : ''}${x.e.state === 'running' ? ' qf-ac__mmtick--running' : ''}`}
            style={{ top: `${at(tops[i]) * 100}%` }}
            aria-label={`Prompt ${i + 1}: ${x.e.prompt}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover((v) => (v === i ? null : v))}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => p.api.current?.scrollToRow(x.row, 'start')}
          />
        ))}
      </div>
      {h && hover !== null && (
        <div className="qf-ac__mmcard" style={{ top: `clamp(0px, calc(${at(tops[hover]) * 100}% - 24px), calc(100% - 140px))` }} role="tooltip">
          <div className="qf-ac__mmhead">
            <span>Prompt {hover + 1} of {shown.length}</span>
            {h.e.at && <time>{relativeTime(h.e.at)}</time>}
          </div>
          <div className="qf-ac__mmprompt">{h.e.prompt || '(no text)'}</div>
          {h.e.reply && <div className="qf-ac__mmreply">{h.e.reply}</div>}
          {!h.e.reply && h.e.state === 'running' && <div className="qf-ac__mmreply qf-ac__mmreply--muted">Working…</div>}
        </div>
      )}
    </div>
  )
})
