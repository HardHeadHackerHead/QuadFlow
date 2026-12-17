/**
 * Pinned pages as picture-in-picture over the chat (PipDock.tsx): where the floating card sits,
 * how big it is, which part of the page it shows, which pin is current and what deserves the
 * user's attention, and what is remembered per chat. Pure and DOM-free (test/pip.test.ts).
 *
 * Geometry is in the chat area's own px (its top-left is 0,0). The card lives in one of four
 * corners; a drag snaps to the nearest one. It never covers what floats over the chat's bottom or
 * top (the "Jump to latest" button, a page's sticky answer bar, the find bar, the minimap): those
 * are obstacles it steps around.
 */
import type { PipRect } from '../page.ts'
import type { Pin } from '../pins.ts'

export type Corner = 'tl' | 'tr' | 'bl' | 'br'
export const CORNERS: readonly Corner[] = ['tl', 'tr', 'bl', 'br']
export type PipSize = 's' | 'm' | 'l'
export const SIZES: readonly PipSize[] = ['s', 'm', 'l']

/** Thumbnail widths by size (px). */
export const SIZE_WIDTH: Record<PipSize, number> = { s: 208, m: 264, l: 340 }
/** The title bar of the card (px). */
export const BAR_HEIGHT = 30
/** Distance from the chat's edges (px). */
export const MARGIN = 12
/** Gap kept to an obstacle (px). */
export const GAP = 8
/** Chats narrower than this start with the pins collapsed to a pill. */
export const NARROW_WIDTH = 520
/** Widest the expanded panel gets (px). */
export const PANEL_MAX_WIDTH = 580
/** Space between stacked thumbnails (px). */
export const STACK_GAP = 8

export interface Size2 {
  w: number
  h: number
}
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** Something floating over the chat the card must not cover. `axis`: how the card steps around it. */
export interface Obstacle extends Box {
  axis: 'x' | 'y'
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export const isTop = (c: Corner) => c[0] === 't'
export const isLeft = (c: Corner) => c[1] === 'l'

/** The corner nearest to a point (the card's center after a drag). */
export function nearestCorner(p: { x: number; y: number }, area: Size2): Corner {
  return `${p.y < area.h / 2 ? 't' : 'b'}${p.x < area.w / 2 ? 'l' : 'r'}` as Corner
}

/** The corner an arrow key moves to (null: no move). */
export function cornerByKey(c: Corner, key: string): Corner | null {
  const v = isTop(c) ? 't' : 'b'
  const h = isLeft(c) ? 'l' : 'r'
  if (key === 'ArrowUp' && v === 'b') return `t${h}` as Corner
  if (key === 'ArrowDown' && v === 't') return `b${h}` as Corner
  if (key === 'ArrowLeft' && h === 'r') return `${v}l` as Corner
  if (key === 'ArrowRight' && h === 'l') return `${v}r` as Corner
  return null
}

const overlaps = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

/**
 * Where a box of `size` sits in `corner` of `area`: `margin` from the edges, then moved away from
 * every obstacle it would touch (up from a bottom obstacle in a bottom corner, down from a top
 * one, sideways from a side one such as the minimap), and kept inside the area.
 */
export function placeBox(corner: Corner, area: Size2, size: Size2, obstacles: readonly Obstacle[] = [], margin = MARGIN): Box {
  const box: Box = {
    x: isLeft(corner) ? margin : area.w - size.w - margin,
    y: isTop(corner) ? margin : area.h - size.h - margin,
    w: size.w,
    h: size.h,
  }
  // A few passes: stepping around one obstacle can bring the box onto another.
  for (let pass = 0; pass < 6; pass++) {
    const hit = obstacles.find((o) => o.w > 0 && o.h > 0 && overlaps(box, o, GAP - 1))
    if (!hit) break
    if (hit.axis === 'x') box.x = isLeft(corner) ? hit.x + hit.w + GAP : hit.x - GAP - box.w
    else box.y = isTop(corner) ? hit.y + hit.h + GAP : hit.y - GAP - box.h
  }
  box.x = clamp(box.x, 0, Math.max(0, area.w - box.w))
  box.y = clamp(box.y, 0, Math.max(0, area.h - box.h))
  return box
}

/** Does `box` touch any obstacle? (Tests: a placed card never does when there is room.) */
export const hitsObstacle = (box: Box, obstacles: readonly Obstacle[]): boolean => obstacles.some((o) => o.w > 0 && o.h > 0 && overlaps(box, o))

/**
 * The boxes of `n` stacked cards of `sizes[i]` in `corner`: the first sits in the corner, the
 * others stack towards the chat's middle (up from a bottom corner, down from a top one).
 */
export function stackBoxes(corner: Corner, area: Size2, sizes: readonly Size2[], obstacles: readonly Obstacle[] = []): Box[] {
  if (!sizes.length) return []
  const total: Size2 = { w: Math.max(...sizes.map((s) => s.w)), h: sizes.reduce((n, s) => n + s.h, 0) + STACK_GAP * (sizes.length - 1) }
  const all = placeBox(corner, area, total, obstacles)
  const out: Box[] = []
  let y = isTop(corner) ? all.y : all.y + all.h
  for (const s of sizes) {
    const x = isLeft(corner) ? all.x : all.x + all.w - s.w
    if (isTop(corner)) {
      out.push({ x, y, w: s.w, h: s.h })
      y += s.h + STACK_GAP
    } else {
      y -= s.h
      out.push({ x, y, w: s.w, h: s.h })
      y -= STACK_GAP
    }
  }
  return out
}

// ---- what the thumbnail shows ------------------------------------------------------------------

/** Page px shown around a `data-qf-pip` region. */
export const REGION_PAD = 6

export interface ThumbView {
  /** The card's body height (px). */
  bodyH: number
  /** Scale of the page (laid out at `layoutW`). */
  scale: number
  /** Translation of the scaled page (px, ≤ 0). */
  tx: number
  ty: number
}

/**
 * How a page laid out `layoutW` px wide (and `pageH` tall) shows in a thumbnail `width` wide: the
 * whole width from the top by default (the body between 38% and 75% of the width tall); with a
 * focus region (`data-qf-pip`) just that region and a little around it, scaled to the thumbnail's
 * width (never enlarged, centered when narrower), the body as tall as the region (18% to 75% of
 * the width).
 */
export function thumbView(width: number, layoutW: number, pageH: number, region: PipRect | null): ThumbView {
  const maxH = Math.round(width * 0.75)
  if (region && region.width > 0 && region.height > 0) {
    // A little of the page around the region (its edges are not cut).
    const pad = Math.min(REGION_PAD, region.left, region.top)
    const r = { top: region.top - pad, left: region.left - pad, width: region.width + 2 * pad, height: region.height + 2 * pad }
    const scale = Math.min(1, width / r.width)
    const bodyH = clamp(Math.round(r.height * scale), Math.round(width * 0.18), maxH)
    const tx = -r.left * scale + Math.max(0, (width - r.width * scale) / 2)
    return { bodyH, scale, tx: Math.min(0, tx), ty: r.top > 0 ? -r.top * scale : 0 }
  }
  const minH = Math.round(width * 0.38)
  const scale = layoutW > 0 ? width / layoutW : 0.35
  return { bodyH: clamp(Math.round((pageH || maxH / scale) * scale), minH, maxH), scale, tx: 0, ty: 0 }
}

/** The thumbnail's size for `size` in a chat `areaW` wide (narrower when the chat is). */
export function thumbWidth(size: PipSize, areaW: number): number {
  return Math.max(160, Math.min(SIZE_WIDTH[size], areaW - 2 * MARGIN - 24))
}

/** The size nearest to a dragged width (the resize handle). */
export function sizeForWidth(w: number): PipSize {
  let best: PipSize = 'm'
  for (const s of SIZES) if (Math.abs(SIZE_WIDTH[s] - w) < Math.abs(SIZE_WIDTH[best] - w)) best = s
  return best
}

export const stepSize = (s: PipSize, d: 1 | -1): PipSize => SIZES[clamp(SIZES.indexOf(s) + d, 0, SIZES.length - 1)]

/** The expanded panel: its width and the height its content wants, inside the free area. */
export function panelSize(area: Size2, contentH: number, obstacles: readonly Obstacle[] = []): Size2 {
  const w = Math.min(PANEL_MAX_WIDTH, Math.max(240, area.w - 2 * MARGIN))
  // Room left between the obstacles at the top and the bottom.
  const top = Math.max(MARGIN, ...obstacles.filter((o) => o.axis === 'y' && o.y < area.h / 2).map((o) => o.y + o.h + GAP))
  const bottom = Math.min(area.h - MARGIN, ...obstacles.filter((o) => o.axis === 'y' && o.y >= area.h / 2).map((o) => o.y - GAP))
  const h = Math.max(160, Math.min(bottom - top, Math.round(contentH)))
  return { w: Math.min(w, area.w), h: Math.min(h, area.h) }
}

// ---- pins, status and attention -----------------------------------------------------------------

export type PinStatus = 'waiting' | 'live' | 'answered' | 'idle'

/** Most urgent first: the pill's dot shows the most urgent pin. */
const URGENCY: Record<PinStatus, number> = { waiting: 3, live: 2, idle: 1, answered: 0 }
export function mostUrgent(statuses: Iterable<PinStatus>): PinStatus {
  let best: PinStatus = 'answered'
  let any = false
  for (const s of statuses) {
    if (!any || URGENCY[s] > URGENCY[best]) best = s
    any = true
  }
  return any ? best : 'idle'
}

/** What a pinned page's state says (the watcher in PipDock computes the inputs). */
export function pinStatus(p: { waiting: boolean; answer: 'none' | 'draft' | 'editing' | 'submitted' | 'declined'; liveAt: string }): PinStatus {
  if (p.waiting && p.answer !== 'submitted' && p.answer !== 'declined') return 'waiting'
  if (p.answer === 'submitted' || p.answer === 'declined') return 'answered'
  return p.liveAt ? 'live' : 'idle'
}

/** What one pin looked like the last time (for {@link attention}). */
export interface PinSeen {
  status: PinStatus
  /** The last live change (an update or pushed data), ISO; '' when none. */
  liveAt: string
}

export interface Attention {
  /** Show this pin now: it started waiting for the user's answer. */
  switchTo: string | null
  /** Pins that changed while shown: flash them softly. */
  flash: string[]
  /** Pins that changed while not shown: mark them (a dot on ‹ ›) until the user looks. */
  badge: string[]
}

/**
 * Compare pins before and after a change. A pin that starts waiting for an answer is switched to
 * (the first one, in pin order); plain live changes never switch: a shown pin flashes, a hidden
 * one gets a badge. The first sight of a pin (no `prev`) is not a change.
 */
export function attention(order: readonly string[], prev: ReadonlyMap<string, PinSeen>, next: ReadonlyMap<string, PinSeen>, shown: ReadonlySet<string>): Attention {
  const out: Attention = { switchTo: null, flash: [], badge: [] }
  for (const id of order) {
    const a = prev.get(id)
    const b = next.get(id)
    if (!a || !b) continue
    if (b.status === 'waiting' && a.status !== 'waiting') {
      if (!out.switchTo && !shown.has(id)) out.switchTo = id
      else if (shown.has(id)) out.flash.push(id)
      continue
    }
    if (b.liveAt && b.liveAt !== a.liveAt) (shown.has(id) ? out.flash : out.badge).push(id)
  }
  return out
}

/**
 * The pins a chat shows: pins of pages this chat showed (in pin order), plus pins shown in every
 * chat. `pages` are this chat's pages by id.
 */
export function chatPins<T extends { id: string }>(pins: readonly Pin[], pages: ReadonlyMap<string, T>): Pin[] {
  return pins.filter((p) => pages.has(p.id) || p.allChats)
}

/** The window of `count` pins shown at once, starting at the current one (wrapping around). */
export function visiblePins<T>(list: readonly T[], current: number, count: number): T[] {
  if (!list.length) return []
  const n = Math.min(Math.max(1, count), list.length)
  const start = ((current % list.length) + list.length) % list.length
  return Array.from({ length: n }, (_, i) => list[(start + i) % list.length])
}

/** The index of pin `id` in `list`, else `fallback` (kept in range). */
export function indexOfPin(list: readonly { id: string }[], id: string | null, fallback = 0): number {
  const i = id ? list.findIndex((p) => p.id === id) : -1
  if (i >= 0) return i
  return list.length ? clamp(fallback, 0, list.length - 1) : 0
}

/**
 * An agent's pin goes once the user has answered its page (submitted or skipped after it was
 * pinned). The user's own pins never go by themselves.
 */
export function shouldAutoUnpin(pin: Pin, answer: { status: string; updatedAt: string } | null): boolean {
  if (pin.by !== 'agent' || !answer || (answer.status !== 'submitted' && answer.status !== 'declined')) return false
  const at = Date.parse(pin.at)
  const ans = Date.parse(answer.updatedAt)
  return !Number.isFinite(at) || !Number.isFinite(ans) || ans >= at
}

// ---- what is remembered per chat --------------------------------------------------------------

export interface PipPrefs {
  corner: Corner
  size: PipSize
  collapsed: boolean
  /** The pin shown (its id), or null for the first. */
  current: string | null
  /** The pin open in the panel (its id), or null: kept so a remount (a project switch) restores it. */
  expanded?: string | null
}

/** Remembered chats at most (the least recently used go first). */
export const MAX_CHATS = 200

export interface PipStore {
  version: 1
  /** The last choices made anywhere: a new chat starts with its corner and size. */
  last: { corner: Corner; size: PipSize } | null
  /** Per chat (`<provider>:<session>`), most recently used last. */
  chats: Record<string, PipPrefs>
}

export const STORE_KEY = 'pip'
export const EMPTY_STORE: PipStore = { version: 1, last: null, chats: {} }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const asCorner = (v: unknown): Corner | null => (typeof v === 'string' && (CORNERS as readonly string[]).includes(v) ? (v as Corner) : null)
const asSize = (v: unknown): PipSize | null => (typeof v === 'string' && (SIZES as readonly string[]).includes(v) ? (v as PipSize) : null)

export function parsePrefs(v: unknown): PipPrefs | null {
  if (!isObj(v)) return null
  const corner = asCorner(v.corner)
  const size = asSize(v.size)
  if (!corner || !size) return null
  const p: PipPrefs = { corner, size, collapsed: v.collapsed === true, current: typeof v.current === 'string' ? v.current : null }
  if (typeof v.expanded === 'string' && !p.collapsed) p.expanded = v.expanded
  return p
}

export function parseStore(v: unknown): PipStore {
  if (!isObj(v)) return EMPTY_STORE
  const chats: Record<string, PipPrefs> = {}
  if (isObj(v.chats)) for (const [k, p] of Object.entries(v.chats)) {
    const prefs = parsePrefs(p)
    if (prefs) chats[k] = prefs
  }
  const last = isObj(v.last) && asCorner(v.last.corner) && asSize(v.last.size) ? { corner: asCorner(v.last.corner)!, size: asSize(v.last.size)! } : null
  return { version: 1, last, chats }
}

/** The key a chat is remembered by. */
export const chatKey = (providerId: string, sessionId: string): string => `${providerId}:${sessionId}`

/**
 * A chat's prefs: what it remembered, else a fresh start in the last corner and size used (bottom
 * right, medium), collapsed when the chat is narrow.
 */
export function prefsFor(store: PipStore, key: string, areaW: number): PipPrefs {
  const own = store.chats[key]
  if (own) return own
  return { corner: store.last?.corner ?? 'br', size: store.last?.size ?? 'm', collapsed: areaW > 0 && areaW < NARROW_WIDTH, current: null }
}

/** The store after a chat's prefs changed (it becomes the most recent; the oldest beyond MAX_CHATS go). */
export function rememberPrefs(store: PipStore, key: string, prefs: PipPrefs, max = MAX_CHATS): PipStore {
  const chats: Record<string, PipPrefs> = {}
  const keys = Object.keys(store.chats).filter((k) => k !== key)
  for (const k of keys.slice(Math.max(0, keys.length - (max - 1)))) chats[k] = store.chats[k]
  chats[key] = prefs
  return { version: 1, last: { corner: prefs.corner, size: prefs.size }, chats }
}
