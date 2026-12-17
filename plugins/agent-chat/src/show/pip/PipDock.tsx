/**
 * Pinned pages as picture-in-picture over the chat: a small floating card in a corner shows the
 * pinned page live (the real page in its sandboxed frame, scaled down to the part that matters:
 * the top, or the page's `data-qf-pip` element). It cycles through the chat's pins (‹ ›), can be
 * dragged (it snaps to the nearest corner), resized (small / medium / large), collapsed to a pill
 * ("● 3 pinned", Alt+P) and expanded in place into a panel where the page is fully interactive.
 * A pin that starts waiting for the user's answer comes forward by itself; other live changes
 * flash softly or mark ‹ ›. Corner, size, collapsed and the current pin are remembered per chat
 * (prefs.ts). Geometry and rules are pure (model.ts).
 *
 * Mounted by ChatScroll inside its scroll wrapper (above the composer and the approval dock, which
 * it therefore never covers): its root is a 0×0 anchor at the wrapper's top-left, the cards are
 * placed in the wrapper's size and step around what floats over the chat (readObstacles()).
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { ArtifactPage } from '../../artifacts/model'
import { Icon, type IconName } from '../../gallery/GalleryParts'
import { useChatSettings } from '../../settings/useChatLook'
import { ShownCard, type CardHead, type PipReport } from '../HtmlCard'
import type { ShownPage } from '../detect.ts'
import { renderCandidates } from '../detect.ts'
import * as answers from '../answers.ts'
import { answerState } from '../answer.ts'
import { agentWaits } from '../reads.ts'
import { attachLive, liveSnapshot, subscribeLive } from '../liveStore.ts'
import { useShowContext } from '../context.ts'
import { setPin, usePins } from '../pinStore.ts'
import type { Pin } from '../pins.ts'
import { popOutPage } from '../popout.ts'
import {
  attention,
  BAR_HEIGHT,
  chatPins,
  cornerByKey,
  indexOfPin,
  isLeft,
  isTop,
  mostUrgent,
  nearestCorner,
  panelSize,
  pinStatus,
  placeBox,
  prefsFor,
  shouldAutoUnpin,
  sizeForWidth,
  stackBoxes,
  stepSize,
  thumbView,
  thumbWidth,
  visiblePins,
  type Box,
  type Corner,
  type Obstacle,
  type PinSeen,
  type PinStatus,
  type PipPrefs,
  type Size2,
} from './model.ts'
import { loadPipStore, pipStore, savePipPrefs } from './prefs.ts'

/** Pins followed for their status at most (the rest show their status once current). */
const MAX_WATCHED = 12
/** An agent's pin goes this long after its page was answered (the confirmation stays readable). */
const AUTO_UNPIN_MS = 2500
/** The expanded panel's head (px; pip.css `.qf-ac__piphead--big`). */
const BIG_HEAD = 34
/** Movement that turns a press into a drag (px). */
const DRAG_SLOP = 4

export interface PipDockProps {
  ctx: PluginContext
  projectRoot: string | null
  home: string | null
  /** The pages this chat showed. */
  pages: readonly ArtifactPage[]
  /** Scroll the chat to a page's item. */
  onJump: (itemId: string) => void
  /** `<provider>:<session>`: what the prefs are remembered by. */
  chatKey: string
}

export function PipDock(p: PipDockProps) {
  const { ctx, projectRoot, chatKey: key } = p
  const pins = usePins(ctx, projectRoot)
  const settings = useChatSettings()
  const perView = Math.max(1, Math.min(3, Number(settings.pipCount) || 1))
  const byId = useMemo(() => new Map(p.pages.map((x) => [x.id, x])), [p.pages])
  const list = useMemo(() => chatPins(pins, byId), [pins, byId])
  const root = useRef<HTMLDivElement>(null)
  const area = useArea(root)
  const obstacles = useObstacles(root, list.length > 0)

  // Prefs: read once, then per chat (a chat that changes its key reads the new key's prefs). They
  // hold everything the dock shows — corner, size, collapsed, the current pin and the pin open in
  // the panel — so a remount (a project switch and back) restores it exactly.
  const [held, setHeld] = useState<{ key: string; prefs: PipPrefs } | null>(() => {
    const st = pipStore()
    return st && st.chats[key] ? { key, prefs: st.chats[key] } : null
  })
  const prefs = held && held.key === key ? held.prefs : null
  useEffect(() => {
    let on = true
    if (!area.w) return
    void loadPipStore(ctx).then((st) => on && setHeld((cur) => (cur && cur.key === key ? cur : { key, prefs: prefsFor(st, key, area.w) })))
    return () => {
      on = false
    }
  }, [ctx, key, area.w > 0])
  const setPrefsState = useCallback(
    (f: (cur: PipPrefs | null) => PipPrefs | null) =>
      setHeld((h) => {
        const cur = h && h.key === key ? h.prefs : null
        const next = f(cur)
        return next ? { key, prefs: next } : h
      }),
    [key],
  )
  const setPrefs = useCallback(
    (patch: Partial<PipPrefs>) =>
      setPrefsState((cur) => {
        if (!cur) return cur
        const next = { ...cur, ...patch }
        savePipPrefs(ctx, key, next)
        return next
      }),
    [ctx, key, setPrefsState],
  )
  // A restored dock appears where it was, without sliding or growing into place: no transitions
  // until its pages measured (or 2.5 s at most).
  const [restoring, setRestoring] = useState(true)
  useEffect(() => {
    const t = window.setTimeout(() => setRestoring(false), 2500)
    return () => window.clearTimeout(t)
  }, [])
  const [reports, setReports] = useState<ReadonlyMap<string, PipReport>>(new Map())
  const [seen, setSeen] = useState<ReadonlyMap<string, PinSeen & { answer: { status: string; updatedAt: string } | null }>>(new Map())
  const [badges, setBadges] = useState<ReadonlySet<string>>(new Set())
  const [flash, setFlash] = useState<ReadonlySet<string>>(new Set())
  const [pulse, setPulse] = useState<string | null>(null)
  const [liveW, setLiveW] = useState<number | null>(null)

  // The pin open in the panel: kept in the prefs; one that is no longer pinned shows as not open
  // (not cleared: right after a remount the pins and pages are still loading).
  const expanded = prefs?.expanded && !prefs.collapsed && list.some((x) => x.id === prefs.expanded) ? prefs.expanded : null
  const setExpanded = useCallback((id: string | null) => setPrefs({ expanded: id }), [setPrefs])
  const idx = indexOfPin(list, prefs?.current ?? null)
  const shown = useMemo(() => (expanded ? list.filter((x) => x.id === expanded) : visiblePins(list, idx, perView)), [list, idx, perView, expanded])
  const shownIds = useMemo(() => new Set(shown.map((x) => x.id)), [shown])
  // Looking at a pin clears its badge.
  useEffect(() => {
    if (prefs?.collapsed) return
    setBadges((b) => ([...b].some((id) => shownIds.has(id)) ? new Set([...b].filter((id) => !shownIds.has(id))) : b))
  }, [shownIds, prefs?.collapsed])

  // Attention: compare what the watchers saw before and now.
  const prevSeen = useRef<ReadonlyMap<string, PinSeen>>(new Map())
  const shownRef = useRef(shownIds)
  shownRef.current = prefs?.collapsed ? new Set() : shownIds
  const onSeen = useCallback((id: string, s: (PinSeen & { answer: { status: string; updatedAt: string } | null }) | null) => {
    setSeen((m) => {
      const cur = m.get(id)
      if (!s) {
        if (!cur) return m
        const n = new Map(m)
        n.delete(id)
        return n
      }
      if (cur && cur.status === s.status && cur.liveAt === s.liveAt && cur.answer?.status === s.answer?.status && cur.answer?.updatedAt === s.answer?.updatedAt) return m
      return new Map(m).set(id, s)
    })
  }, [])
  const listRef = useRef(list)
  listRef.current = list
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  useEffect(() => {
    const order = listRef.current.map((x) => x.id)
    const a = attention(order, prevSeen.current, seen, shownRef.current)
    prevSeen.current = seen
    if (a.switchTo) {
      // Not away from a page the user is working in (expanded): mark ‹ › instead.
      if (expandedRef.current) setBadges((b) => new Set([...b, a.switchTo!]))
      else {
        setPrefs({ current: a.switchTo })
        setPulse(a.switchTo)
      }
    }
    for (const id of a.flash) if (seen.get(id)?.status === 'waiting') setPulse(id)
    const soft = a.flash.filter((id) => seen.get(id)?.status !== 'waiting')
    if (soft.length) {
      setFlash((f) => new Set([...f, ...soft]))
      window.setTimeout(() => setFlash((f) => new Set([...f].filter((x) => !soft.includes(x)))), 1100)
    }
    if (a.badge.length) setBadges((b) => new Set([...b, ...a.badge]))
  }, [seen, setPrefs])
  // Three pulses, or less when the wait ends first (answered, or the agent stopped waiting).
  useEffect(() => {
    if (!pulse) return
    const t = window.setTimeout(() => setPulse(null), 2600)
    return () => window.clearTimeout(t)
  }, [pulse])
  const pulseStatus = pulse ? seen.get(pulse)?.status : undefined
  useEffect(() => {
    if (pulse && pulseStatus !== 'waiting') setPulse(null)
  }, [pulse, pulseStatus])

  // An agent's pin goes once its page is answered.
  useEffect(() => {
    const due = list.filter((pin) => shouldAutoUnpin(pin, seen.get(pin.id)?.answer ?? null))
    if (!due.length) return
    const t = window.setTimeout(() => {
      for (const pin of due) void setPin(ctx, projectRoot, pin.id, pin.title, false).catch(() => undefined)
    }, AUTO_UNPIN_MS)
    return () => window.clearTimeout(t)
  }, [list, seen, ctx, projectRoot])

  // Alt+P anywhere in the chat shows / hides the pins.
  useEffect(() => {
    const chat = root.current?.closest('.qf-ac') as HTMLElement | null
    if (!chat || !list.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyP') {
        // Not while a subagent's view covers the timeline.
        if (root.current && getComputedStyle(root.current).visibility === 'hidden') return
        e.preventDefault()
        e.stopPropagation()
        setPrefsState((cur) => {
          if (!cur) return cur
          const next = { ...cur, collapsed: !cur.collapsed, expanded: null }
          savePipPrefs(ctx, key, next)
          return next
        })
      }
    }
    chat.addEventListener('keydown', onKey)
    return () => chat.removeEventListener('keydown', onKey)
  }, [list.length > 0, ctx, key, setPrefsState])

  const statusOf = (id: string): PinStatus => seen.get(id)?.status ?? 'idle'
  const pageOf = useCallback((pin: Pin): ShownPage => {
    const pg = byId.get(pin.id)
    return { id: pin.id, title: pin.title || pg?.title || pin.id, file: pg?.file ?? null }
  }, [byId])
  const toast = (title: string) => (e: unknown) => ctx.notifications.toast({ kind: 'error', title, body: e instanceof Error ? e.message : String(e) })

  // ---- geometry -------------------------------------------------------------------------------
  const corner: Corner = prefs?.corner ?? 'br'
  const size = prefs?.size ?? 'm'
  const panelContent = (id: string) => {
    const r = reports.get(id)
    // The page, what the card shows around it (its head, the answer bar), the borders.
    return (r?.height ?? 360) + (barHeights.current.get(id) || BIG_HEAD) + 2
  }
  const barHeights = useRef(new Map<string, number>())
  const measured = !!prefs && !!area.w && (list.length === 0 || shown.every((x) => reports.has(x.id)))
  useEffect(() => {
    if (!restoring || !measured) return
    const t = window.setTimeout(() => setRestoring(false), 300)
    return () => window.clearTimeout(t)
  }, [restoring, measured])
  const [, bump] = useState(0)
  const panel = expanded ? panelSize(area, panelContent(expanded), obstacles) : null
  const layoutW = panelSize(area, 0, obstacles).w - 2
  const tw = liveW ?? thumbWidth(size, area.w)
  const views = shown.map((pin) => {
    const r = reports.get(pin.id)
    // The body inside the card's 1px borders.
    return thumbView(tw - 2, layoutW, r?.height ?? 0, r?.region ?? null)
  })
  const sizes: Size2[] = expanded && panel ? [panel] : views.map((v) => ({ w: tw, h: BAR_HEIGHT + v.bodyH + 2 }))
  const boxes: Box[] = expanded && panel ? [placeBox(corner, area, panel, obstacles)] : stackBoxes(corner, area, sizes, obstacles)

  // ---- drag (whole stack), resize -------------------------------------------------------------
  const cards = useRef(new Map<string, HTMLDivElement>())
  const drag = useRef<{ id: string; x: number; y: number; pointer: number; moved: boolean; boxes: Box[]; mode: 'move' | 'resize'; w0: number; fromBody: boolean } | null>(null)
  // While dragging, pages' frames (out-of-process) must not take the pointer from the capture.
  useEffect(() => () => shield(false), [])
  const onPointerDown = (id: string, e: ReactPointerEvent<HTMLDivElement>, mode: 'move' | 'resize' = 'move') => {
    if (e.button !== 0) return
    const t = e.target as HTMLElement
    if (mode === 'move' && t.closest('button, a, input, select, textarea, [data-pip-nodrag]')) return
    if (mode === 'move' && expanded && !t.closest('.qf-ac__piphead')) return
    if (drag.current) endDrag(drag.current) // a drag whose release was lost
    shield(mode)
    e.preventDefault()
    e.stopPropagation()
    // The card takes the focus (keys: arrows, Esc, + / −); preventDefault above keeps it from moving.
    ;(e.currentTarget.closest('.qf-ac__pip') as HTMLElement | null)?.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId, moved: false, boxes, mode, w0: tw, fromBody: !t.closest('.qf-ac__piphead') || !!t.closest('.qf-ac__piptitle') }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < DRAG_SLOP) return
    d.moved = true
    if (d.mode === 'resize') {
      const grow = isLeft(corner) ? dx : -dx
      setLiveW(Math.max(160, Math.min(area.w - 24, d.w0 + grow)))
      return
    }
    // Move every card of the stack with the pointer (transform only: no layout, no re-render).
    shown.forEach((pin, i) => {
      const el = cards.current.get(pin.id)
      const b = d.boxes[i]
      if (!el || !b) return
      el.classList.add('qf-ac__pip--dragging')
      el.style.transform = `translate3d(${b.x + dx}px, ${b.y + dy}px, 0)`
    })
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    shield(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* gone */
    }
    if (d.mode === 'resize') {
      if (d.moved) setPrefs({ size: sizeForWidth(liveW ?? tw) })
      setLiveW(null)
      return
    }
    // Back to the box React last rendered (it does not write a style it thinks is unchanged); a
    // new corner then animates from the drop point.
    const settle = () =>
      shown.forEach((pin, i) => {
        const el = cards.current.get(pin.id)
        if (!el) return
        el.classList.remove('qf-ac__pip--dragging')
        const b = d.boxes[i]
        if (b) el.style.transform = `translate3d(${b.x}px, ${b.y}px, 0)`
      })
    if (!d.moved) {
      settle()
      if (!expanded && d.fromBody) expand(d.id)
      return
    }
    // Snap: the corner nearest to where the stack's first card was dropped.
    const b = d.boxes[0]
    const c = nearestCorner({ x: b.x + b.w / 2 + (e.clientX - d.x), y: b.y + b.h / 2 + (e.clientY - d.y) }, area)
    if (c !== corner) {
      for (const pin of shown) cards.current.get(pin.id)?.classList.remove('qf-ac__pip--dragging')
      setPrefs({ corner: c })
    } else settle() // back to where it was
  }
  /** Put the stack back where it was (a cancelled drag). */
  const endDrag = (d: NonNullable<typeof drag.current>) => {
    drag.current = null
    shield(false)
    setLiveW(null)
    shown.forEach((pin, i) => {
      const el = cards.current.get(pin.id)
      if (!el) return
      el.classList.remove('qf-ac__pip--dragging')
      if (d.boxes[i]) el.style.transform = `translate3d(${d.boxes[i].x}px, ${d.boxes[i].y}px, 0)`
    })
  }
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current && drag.current.pointer === e.pointerId) endDrag(drag.current)
  }

  const expand = (id: string) => {
    setPrefs({ current: id, expanded: id })
    setBadges((b) => (b.has(id) ? new Set([...b].filter((x) => x !== id)) : b))
    window.setTimeout(() => cards.current.get(id)?.focus({ preventScroll: true }), 30)
  }
  const shrink = () => {
    const id = expanded
    setExpanded(null)
    if (id) window.setTimeout(() => cards.current.get(id)?.focus({ preventScroll: true }), 30)
  }
  const cycle = (d: 1 | -1) => {
    if (list.length < 2) return
    const next = list[(idx + d + list.length) % list.length]
    setPrefs(expanded ? { current: next.id, expanded: next.id } : { current: next.id })
  }
  const collapse = () => setPrefs({ collapsed: true, expanded: null })
  const restore = () => setPrefs({ collapsed: false })

  const onCardKey = (id: string, e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      if (e.key === 'Escape' && expanded && !document.querySelector('.qf-ac__htmloverlay')) (e.preventDefault(), shrink())
      return
    }
    const to = cornerByKey(corner, e.key)
    if (to) {
      e.preventDefault()
      setPrefs({ corner: to })
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault()
      shrink()
    } else if ((e.key === 'Enter' || e.key === ' ') && !expanded) {
      e.preventDefault()
      expand(id)
    } else if ((e.key === '+' || e.key === '=') && !expanded) {
      e.preventDefault()
      setPrefs({ size: stepSize(size, 1) })
    } else if (e.key === '-' && !expanded) {
      e.preventDefault()
      setPrefs({ size: stepSize(size, -1) })
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault()
      cycle(e.key === 'PageDown' ? 1 : -1)
    }
  }

  // The answer bar under an expanded page (its height makes the panel's).
  const onBarHeight = useCallback((id: string, h: number) => {
    if (barHeights.current.get(id) === h) return
    barHeights.current.set(id, h)
    bump((n) => n + 1)
  }, [])
  const onReport = useCallback((id: string, r: PipReport) => {
    setReports((m) => {
      const cur = m.get(id)
      if (cur && cur.height === r.height && JSON.stringify(cur.region) === JSON.stringify(r.region)) return m
      return new Map(m).set(id, r)
    })
  }, [])

  const watched = list.slice(0, MAX_WATCHED)
  const watchers = watched.map((pin) => <PinWatcher key={pin.id} ctx={ctx} page={pageOf(pin)} env={{ projectRoot, home: p.home }} onSeen={onSeen} />)
  const dock = (children: ReactNode, attrs: Record<string, string | undefined> = {}) => (
    <div ref={root} className="qf-ac__pipdock" data-testid="agent-chat-pip" data-corner={prefs?.corner} data-size={prefs?.size} data-restoring={restoring ? '1' : undefined} {...attrs}>
      {watchers}
      {children}
    </div>
  )
  if (!list.length || !prefs || !area.w) return dock(null)

  const badgeDir = (d: 1 | -1) =>
    [...badges].some((id) => {
      const j = list.findIndex((x) => x.id === id)
      if (j < 0 || shownIds.has(id)) return false
      const fwd = (j - idx + list.length) % list.length
      return d === 1 ? fwd <= list.length - fwd : fwd > list.length - fwd
    })
  // "2/5", "2–3/5" for a stack; nothing when every pin shows.
  const countText =
    list.length < 2 || (!expanded && shown.length >= list.length) ? '' : shown.length > 1 ? `${idx + 1}–${((idx + shown.length - 1) % list.length) + 1}/${list.length}` : `${idx + 1}/${list.length}`

  if (prefs.collapsed) {
    const urgent = mostUrgent(list.map((x) => statusOf(x.id)))
    return dock(<Pill corner={corner} area={area} obstacles={obstacles} count={list.length} status={urgent} pulse={!!pulse} onRestore={restore} />, { 'data-collapsed': '1' })
  }

  return dock(
    <>
        {shown.map((pin, i) => {
          const b = boxes[i]
          const v = views[i]
          if (!b || !v) return null
          const big = expanded === pin.id
          const status = statusOf(pin.id)
          const first = i === 0
          const page = pageOf(pin)
          const inChat = byId.get(pin.id)
          const head = (h: CardHead | null) => (
            <PipHead
              title={page.title}
              status={status}
              count={first || big ? countText : ''}
              arrows={(first || big) && list.length > perView ? { prev: () => cycle(-1), next: () => cycle(1), dotPrev: badgeDir(-1), dotNext: badgeDir(1) } : null}
              onCollapse={first || big ? collapse : null}
              big={big}
              agentPin={pin.by === 'agent'}
              h={h}
              allChats={!!pin.allChats}
              onAllChats={() => void setPin(ctx, projectRoot, pin.id, pin.title, true, { allChats: !pin.allChats }).catch(toast('Could not save the pin'))}
              onJump={inChat ? () => (shrink(), p.onJump(inChat.itemId)) : null}
              onShrink={shrink}
              onUnpin={() => void setPin(ctx, projectRoot, pin.id, pin.title, false).catch(toast('Could not unpin'))}
              onPopOut={() => {
                void answers.flush(pin.id)
                popOutPage(ctx, { id: pin.id, title: page.title, file: page.file ?? null, projectRoot }).catch(toast('Could not pop out the page'))
              }}
            />
          )
          const style: CSSProperties = { transform: `translate3d(${b.x}px, ${b.y}px, 0)`, width: b.w, height: b.h }
          return (
            <div
              key={pin.id}
              ref={(el) => {
                if (el) cards.current.set(pin.id, el)
                else cards.current.delete(pin.id)
              }}
              className={`qf-ac__pip qf-ac__pip--${status}${big ? ' qf-ac__pip--big' : ''}${flash.has(pin.id) ? ' qf-ac__pip--flash' : ''}${pulse === pin.id ? ' qf-ac__pip--pulse' : ''}${liveW !== null ? ' qf-ac__pip--resizing' : ''}`}
              style={style}
              data-testid="agent-chat-pip-card"
              data-page={pin.id}
              data-status={status}
              data-big={big ? '1' : undefined}
              data-agent-pin={pin.by === 'agent' ? '1' : undefined}
              tabIndex={0}
              role={big ? 'dialog' : 'group'}
              aria-label={big ? `${page.title} (pinned page)` : `Pinned page: ${page.title}. Enter to open, arrow keys move it to another corner, Alt+P hides pins.`}
              onPointerDown={(e) => onPointerDown(pin.id, e)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onLostPointerCapture={onPointerCancel}
              onKeyDown={(e) => onCardKey(pin.id, e)}
            >
              <PipBody
                page={page}
                big={big}
                layoutW={layoutW}
                view={v}
                head={head}
                onReport={onReport}
                onBarHeight={onBarHeight}
                onEscape={() => !document.querySelector('.qf-ac__htmloverlay') && shrink()}
              />
              {!big && first && (
                <div
                  className={`qf-ac__pipgrip qf-ac__pipgrip--${isTop(corner) ? 'b' : 't'}${isLeft(corner) ? 'r' : 'l'}`}
                  data-testid="agent-chat-pip-resize"
                  data-pip-nodrag
                  title="Drag to resize (small, medium, large); + / − with the card focused"
                  onPointerDown={(e) => onPointerDown(pin.id, e, 'resize')}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerCancel}
                  onLostPointerCapture={onPointerCancel}
                />
              )}
            </div>
          )
        })}
    </>,
    { 'data-expanded': expanded ? '1' : undefined },
  )
}

/** While a card is dragged, frames under the pointer must not swallow its events (pip.css). */
function shield(on: false | 'move' | 'resize') {
  if (on) document.documentElement.setAttribute('data-qf-pipdrag', on)
  else document.documentElement.removeAttribute('data-qf-pipdrag')
}

/** The page of one card: the thumbnail (scaled, inert) or the expanded panel (interactive). */
const PipBody = memo(function PipBody(p: {
  page: ShownPage
  big: boolean
  layoutW: number
  view: { bodyH: number; scale: number; tx: number; ty: number }
  head: (h: CardHead | null) => ReactNode
  onReport: (id: string, r: PipReport) => void
  onBarHeight: (id: string, h: number) => void
  onEscape: () => void
}) {
  const { page, big, layoutW, view, onReport, onBarHeight } = p
  const box = useRef<HTMLDivElement>(null)
  const report = useCallback((r: PipReport) => onReport(page.id, r), [onReport, page.id])
  // What the expanded card shows around the page (its head, a feedback note, the answer bar): the
  // panel is as tall as that plus the page.
  useLayoutEffect(() => {
    const el = box.current
    const card = el?.querySelector<HTMLElement>('.qf-ac__htmlcard--pip')
    if (!el || !card || typeof ResizeObserver === 'undefined') return
    const parts = () => [...card.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('qf-ac__pipview'))
    const ro = new ResizeObserver(() => read())
    const read = () => onBarHeight(page.id, parts().reduce((n, c) => n + c.offsetHeight, 0))
    const watch = () => {
      ro.disconnect()
      for (const c of parts()) ro.observe(c)
      read()
    }
    watch()
    const mo = new MutationObserver(watch)
    mo.observe(card, { childList: true })
    return () => (ro.disconnect(), mo.disconnect())
  }, [page.id, onBarHeight])
  const pipView = useMemo(
    () =>
      big
        ? { mini: false, style: undefined, innerStyle: { width: '100%' } }
        : {
            mini: true,
            style: { height: view.bodyH } as CSSProperties,
            innerStyle: { width: layoutW, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` } as CSSProperties,
          },
    [big, layoutW, view.bodyH, view.scale, view.tx, view.ty],
  )
  return (
    <div className="qf-ac__pipcard" ref={box}>
      {/* The card's own head in the panel (with its actions); our compact bar in the thumbnail. */}
      {!big && p.head(null)}
      <ShownCard page={page} variant="pip" pipView={pipView} onPip={report} onEscape={p.onEscape} renderHead={big ? (h) => p.head(h) : () => null} />
    </div>
  )
})

function StatusDot({ status }: { status: PinStatus }) {
  const label = status === 'waiting' ? 'Waiting for your answer' : status === 'live' ? 'Live' : status === 'answered' ? 'Answered' : 'Pinned'
  return status === 'answered' ? (
    <span className="qf-ac__pipdot qf-ac__pipdot--answered" title={label} aria-label={label} data-testid="agent-chat-pip-status">
      <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden>
        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  ) : (
    <span className={`qf-ac__pipdot qf-ac__pipdot--${status}`} title={label} aria-label={label} data-testid="agent-chat-pip-status" />
  )
}

function HeadBtn(p: { icon: IconName; label: string; onClick: () => void; testid?: string; pressed?: boolean; dot?: boolean }) {
  return (
    <button
      type="button"
      className={`qf-ac__pipbtn${p.pressed ? ' qf-ac__pipbtn--on' : ''}`}
      onClick={(e) => (e.stopPropagation(), p.onClick())}
      title={p.label}
      aria-label={p.label}
      aria-pressed={p.pressed}
      data-testid={p.testid}
    >
      <Icon name={p.icon} size={12} />
      {p.dot && <span className="qf-ac__pipbtndot" aria-label="(changed)" />}
    </button>
  )
}

function PipHead(p: {
  title: string
  status: PinStatus
  count: string
  arrows: { prev: () => void; next: () => void; dotPrev: boolean; dotNext: boolean } | null
  onCollapse: (() => void) | null
  big: boolean
  agentPin: boolean
  h: CardHead | null
  allChats: boolean
  onAllChats: () => void
  onJump: (() => void) | null
  onShrink: () => void
  onUnpin: () => void
  onPopOut: () => void
}) {
  const h = p.h
  return (
    <div className={`qf-ac__piphead${p.big ? ' qf-ac__piphead--big' : ''}`} data-testid="agent-chat-pip-head">
      <StatusDot status={p.status} />
      <span className="qf-ac__piptitle" title={`${p.title}${p.agentPin ? '\nPinned by the agent: unpins itself once you answer it' : ''}`}>
        {p.title}
      </span>
      {p.big && h?.badge}
      {p.count && (
        <span className="qf-ac__pipcount" data-testid="agent-chat-pip-count">
          {p.count}
        </span>
      )}
      {p.arrows && (
        <>
          <HeadBtn icon="prev" label="Previous pinned page" onClick={p.arrows.prev} testid="agent-chat-pip-prev" dot={p.arrows.dotPrev} />
          <HeadBtn icon="next" label="Next pinned page" onClick={p.arrows.next} testid="agent-chat-pip-next" dot={p.arrows.dotNext} />
        </>
      )}
      {p.big && h && (
        <>
          <span className="qf-ac__pipsep" aria-hidden />
          {h.feedback}
          <HeadBtn icon="chats" label={p.allChats ? 'Shown in every chat of the project (click: only in the chat that showed it)' : 'Show in all chats of this project'} onClick={p.onAllChats} pressed={p.allChats} testid="agent-chat-pip-allchats" />
          {p.onJump && <HeadBtn icon="jump" label="Show it in the chat" onClick={p.onJump} testid="agent-chat-pip-jump" />}
          {h.popOut && <HeadBtn icon="pop" label="Pop out into its own tile" onClick={p.onPopOut} testid="agent-chat-pip-popout" />}
          {h.openFull && <HeadBtn icon="full" label="Fullscreen" onClick={h.openFull} testid="agent-chat-pip-full" />}
          <HeadBtn icon="pin-on" label={p.agentPin ? 'Unpin (pinned by the agent)' : 'Unpin'} onClick={p.onUnpin} testid="agent-chat-pip-unpin" />
          <HeadBtn icon="shrink" label="Shrink (Esc)" onClick={p.onShrink} testid="agent-chat-pip-shrink" />
        </>
      )}
      {!p.big && p.onCollapse && <HeadBtn icon="min" label="Collapse pinned pages (Alt+P)" onClick={p.onCollapse} testid="agent-chat-pip-collapse" />}
    </div>
  )
}

/** "● 3 pinned" in the corner. */
function Pill(p: { corner: Corner; area: Size2; obstacles: readonly Obstacle[]; count: number; status: PinStatus; pulse: boolean; onRestore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [size, setSize] = useState<Size2>({ w: 104, h: 28 })
  useLayoutEffect(() => {
    const el = ref.current
    if (el && (el.offsetWidth !== size.w || el.offsetHeight !== size.h)) setSize({ w: el.offsetWidth, h: el.offsetHeight })
  })
  const b = placeBox(p.corner, p.area, size, p.obstacles)
  return (
    <button
      ref={ref}
      type="button"
      className={`qf-ac__pippill qf-ac__pippill--${p.status}${p.pulse ? ' qf-ac__pippill--pulse' : ''}`}
      style={{ transform: `translate3d(${b.x}px, ${b.y}px, 0)` }}
      onClick={p.onRestore}
      title="Show pinned pages (Alt+P)"
      aria-label={`${p.count} pinned ${p.count === 1 ? 'page' : 'pages'}: show them (Alt+P)`}
      data-testid="agent-chat-pip-pill"
      data-corner={p.corner}
      data-status={p.status}
    >
      <StatusDot status={p.status} />
      {p.count} pinned
    </button>
  )
}

/**
 * Follows one pinned page without showing it: its answer (waiting? answered?) and live changes,
 * for the status dots, the pill and attention.
 */
function PinWatcher(p: { ctx: PluginContext; page: ShownPage; env: { projectRoot: string | null; home: string | null }; onSeen: (id: string, s: (PinSeen & { answer: { status: string; updatedAt: string } | null }) | null) => void }) {
  const { ctx, page, onSeen } = p
  const { projectRoot, home } = p.env
  const { reads } = useShowContext()
  const readsRef = useRef(reads)
  readsRef.current = reads
  const [tick, setTick] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let on = true
    const offs: (() => void)[] = []
    const bump = () => setTick((n) => n + 1)
    void (async () => {
      const loc = await locate(ctx, page, { projectRoot, home })
      if (!on || !loc) return
      const a = answers.attach(ctx, page.id, page.file, loc, { projectRoot })
      const where = answers.locationOf(page.id)
      const lv = where ? attachLive(ctx, page.id, where) : null
      offs.push(a.detach, () => lv?.detach(), answers.subscribe(page.id, bump), subscribeLive(page.id, bump))
      await Promise.all([a.ready, lv?.ready])
      if (on) setReady(true)
    })()
    return () => {
      on = false
      offs.splice(0).forEach((off) => off())
      onSeen(page.id, null)
    }
    // The page by id (a new object for the same page does not restart it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, page.id, page.file, projectRoot, home])
  useEffect(() => {
    if (!ready) return
    const snap = answers.snapshot(page.id)
    const live = liveSnapshot(page.id)
    const st = answerState(snap?.file ?? null)
    const liveAt = [live.revision > 1 ? live.updatedAt : '', live.dataRevision > 0 ? live.dataAt : ''].filter(Boolean).sort().pop() ?? ''
    const waiting = agentWaits(!!snap?.waiting, readsRef.current.get(page.id) ?? null)
    const status = pinStatus({ waiting, answer: st, liveAt })
    onSeen(page.id, { status, liveAt, answer: snap?.file && snap.file.status !== 'draft' ? { status: snap.file.status, updatedAt: snap.file.updatedAt } : null })
  }, [ready, tick, reads, page.id, onSeen])
  return null
}

/** Where a page's file is (the first candidate that exists). */
async function locate(ctx: PluginContext, page: ShownPage, env: { projectRoot: string | null; home: string | null }): Promise<{ scope: string; rel: string } | null> {
  for (const c of renderCandidates(page, env)) {
    try {
      const o = c.scope === 'projectPluginLocal' && env.projectRoot && answers.supportsProjectRoot(ctx) ? { projectRoot: env.projectRoot } : undefined
      const st = await ctx.fs.stat(c.rel, c.scope, o)
      if (st?.kind === 'file') return c
    } catch {
      /* next */
    }
  }
  return null
}

// ---- the chat area and what floats over it ----------------------------------------------------

/**
 * The size of the chat's scroll wrapper, the dock's parent. (The dock's root is a 0×0 anchor at its
 * top-left: nothing but the cards may lie over the chat, or the pages' out-of-process frames under
 * it stop getting the pointer reliably.)
 */
function useArea(root: RefObject<HTMLDivElement>): Size2 {
  const [a, setA] = useState<Size2>({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = root.current?.parentElement
    if (!el) return
    const read = () => setA((cur) => (cur.w === el.clientWidth && cur.h === el.clientHeight ? cur : { w: el.clientWidth, h: el.clientHeight }))
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [root])
  return a
}

/** Obstacles over the chat, relative to the wrapper. */
function readObstacles(wrap: HTMLElement, scroller: HTMLElement | null): Obstacle[] {
  const wr = wrap.getBoundingClientRect()
  const out: Obstacle[] = []
  const add = (el: Element | null, axis: 'x' | 'y') => {
    if (!el) return
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return
    const top = Math.max(r.top, wr.top)
    const bottom = Math.min(r.bottom, wr.bottom)
    if (bottom <= top) return
    out.push({ x: Math.round(r.left - wr.left), y: Math.round(top - wr.top), w: Math.round(r.width), h: Math.round(bottom - top), axis })
  }
  for (const el of wrap.children) {
    if (el.classList.contains('qf-ac__pipdock')) continue
    if (el.classList.contains('qf-ac__jump') || el.classList.contains('qf-ac__findbar')) add(el, 'y')
    else if (el.classList.contains('qf-ac__minimap') || el.classList.contains('qf-ac__arts')) add(el, 'x')
  }
  // A page's answer bar stuck to the bottom of the chat.
  for (const el of wrap.querySelectorAll('.qf-ac__htmlcard--stuck > .qf-ac__ansbar--sticky')) add(el, 'y')
  // The scrollbar.
  if (scroller) {
    const sb = scroller.offsetWidth - scroller.clientWidth
    if (sb > 0) out.push({ x: Math.round(wrap.clientWidth - sb), y: 0, w: sb, h: wrap.clientHeight, axis: 'x' })
  }
  return out
}

function useObstacles(root: RefObject<HTMLDivElement>, on: boolean): Obstacle[] {
  const [obs, setObs] = useState<Obstacle[]>([])
  const sig = useRef('')
  useEffect(() => {
    const el = root.current?.parentElement
    if (!el || !on) return
    const sc = el.querySelector<HTMLElement>(':scope > .qf-ac__scroll')
    let raf = 0
    let t = 0
    const read = () => {
      raf = 0
      const next = readObstacles(el, sc)
      const s = JSON.stringify(next)
      if (s !== sig.current) {
        sig.current = s
        setObs(next)
      }
    }
    const soon = () => {
      if (!raf) raf = requestAnimationFrame(read)
      window.clearTimeout(t)
      t = window.setTimeout(read, 160)
    }
    read()
    sc?.addEventListener('scroll', soon, { passive: true })
    window.addEventListener('resize', soon)
    const mo = new MutationObserver(soon)
    mo.observe(el, { childList: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(soon) : null
    ro?.observe(el)
    // The sticky answer bar and "Jump to latest" also follow state changes without a scroll.
    const iv = window.setInterval(read, 700)
    return () => {
      sc?.removeEventListener('scroll', soon)
      window.removeEventListener('resize', soon)
      mo.disconnect()
      ro?.disconnect()
      window.clearInterval(iv)
      window.clearTimeout(t)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [root, on])
  return obs
}
