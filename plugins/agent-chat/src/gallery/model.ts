/**
 * The gallery's data, shared by the Artifacts panel (this session) and the project Gallery (every
 * session of the project). Pure and DOM-free (unit-tested in `test/gallery.test.ts`).
 *
 * Pages come from the renders folder listing (one `fs.list`), with small side files read only
 * where they exist: `<id>.meta.json` (title, revision), `<id>.answer.json` (answered / draft),
 * `<id>.waiting.json`, `<id>.feedback.json`, `<id>.data.json`. Sessions are known from the
 * project's gallery index (`gallery/index.json`, written by the chats: index.ts).
 */
import { isRenderId } from '../show/detect.ts'
import { idTime } from '../show/live.ts'
import type { Pin } from '../show/pins.ts'
import { pinnedFirst } from '../show/pins.ts'

export type PageAnswerState = 'none' | 'draft' | 'editing' | 'submitted' | 'declined'

/** What the renders folder says about one page. */
export interface RenderFiles {
  id: string
  /** Newest change to any of its files (ms). */
  modifiedAt: number
  size: number
  meta: boolean
  answer: boolean
  waiting: boolean
  feedback: boolean
  data: boolean
  /** Earlier revisions kept (`<id>.v<n>.html`). */
  versions: number
}

const SIDE = /^(.+?)\.(meta|answer|waiting|feedback|data)\.json$/
const VERSION = /^(.+?)\.v(\d+)\.html$/

/** The pages in a renders folder listing (newest first). */
export function readRendersListing(entries: readonly { name: string; kind: string; size: number; modifiedAt: number }[]): RenderFiles[] {
  const by = new Map<string, RenderFiles>()
  const get = (id: string) => {
    let r = by.get(id)
    if (!r) by.set(id, (r = { id, modifiedAt: 0, size: 0, meta: false, answer: false, waiting: false, feedback: false, data: false, versions: 0 }))
    return r
  }
  const pages = new Set<string>()
  for (const e of entries) {
    if (e.kind !== 'file') continue
    const side = SIDE.exec(e.name)
    const ver = VERSION.exec(e.name)
    let id: string | null = null
    if (side && isRenderId(side[1])) {
      id = side[1]
      get(id)[side[2] as 'meta' | 'answer' | 'waiting' | 'feedback' | 'data'] = true
    } else if (ver && isRenderId(ver[1])) {
      id = ver[1]
      get(id).versions++
    } else if (e.name.endsWith('.html') && isRenderId(e.name.slice(0, -5))) {
      id = e.name.slice(0, -5)
      pages.add(id)
      get(id).size = e.size
    }
    if (id) get(id).modifiedAt = Math.max(get(id).modifiedAt, e.modifiedAt || 0)
  }
  return [...by.values()].filter((r) => pages.has(r.id)).sort((a, b) => b.modifiedAt - a.modifiedAt || (a.id < b.id ? 1 : -1))
}

/** A title from a render id's slug, for pages whose meta file is missing (`…-sales-by-region` → "Sales by region"). */
export function titleFromId(id: string): string {
  const slug = /^\d{8}-\d{6}-[0-9a-z]{4}-(.+)$/.exec(id)?.[1]
  if (!slug) return 'Untitled page'
  const t = slug.replace(/-+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export interface SessionRef {
  providerId: string
  sessionId: string
  title: string | null
}

/** One page as the gallery shows it. */
export interface GalleryPage {
  id: string
  title: string
  /** When it was shown (ms). */
  at: number
  /** The chat item that showed it (this session's gallery: jump there). */
  itemId?: string
  /** The session that showed it (project gallery). */
  session?: SessionRef | null
  /** The absolute path `quadflow show` printed, when known. */
  file?: string | null
}

export interface GalleryImage {
  key: string
  /** A data URL, or '' for an image file (`path`). */
  src: string
  path?: string
  /** A file in the plugin's `projectPluginLocal` scope (images kept by the gallery index). */
  local?: string
  label: string
  at: number
  itemId?: string
  session?: SessionRef | null
}

export interface GalleryLink {
  url: string
  title: string
  at: number
  itemId?: string
  session?: SessionRef | null
}

/** The state shown on a page's card. */
export interface PageStatus {
  answer: PageAnswerState
  waiting: boolean
  feedback: 'up' | 'down' | null
  revision: number
  live: boolean
}

export const NO_STATUS: PageStatus = { answer: 'none', waiting: false, feedback: null, revision: 1, live: false }

export type PageFilter = 'all' | 'pinned' | 'asks' | 'live'

/**
 * Pages to show: matching `q` (title, session title, id) and `filter`, pinned first (in pin
 * order), then newest first.
 */
export function selectPages(pages: readonly GalleryPage[], o: { q?: string; filter?: PageFilter; pins: readonly Pin[]; status?: (id: string) => PageStatus }): GalleryPage[] {
  const q = (o.q ?? '').trim().toLowerCase()
  const pinned = new Set(o.pins.map((p) => p.id))
  const st = o.status ?? (() => NO_STATUS)
  const list = pages.filter((p) => {
    if (q && !`${p.title} ${p.session?.title ?? ''} ${p.id}`.toLowerCase().includes(q)) return false
    if (o.filter === 'pinned') return pinned.has(p.id)
    if (o.filter === 'asks') return st(p.id).answer !== 'none' || st(p.id).waiting
    if (o.filter === 'live') return st(p.id).live
    return true
  })
  const newest = [...list].sort((a, b) => b.at - a.at)
  return pinnedFirst(newest, o.pins)
}

/** When a page was shown: its meta, else its id's timestamp, else the file's time. */
export function pageTime(id: string, metaCreated: string | null | undefined, modifiedAt: number): number {
  const m = metaCreated ? Date.parse(metaCreated) : NaN
  if (Number.isFinite(m)) return m
  return idTime(id)?.getTime() ?? modifiedAt
}

/** "Today 14:30", "Yesterday", "Mon 9:05", "12 Dec" — short and local. */
export function shortWhen(ms: number, now: number = Date.now()): string {
  if (!ms) return ''
  const d = new Date(ms)
  const n = new Date(now)
  const hm = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(n) - day(d)) / 86_400_000)
  if (diff === 0) return hm
  if (diff === 1) return `Yesterday ${hm}`
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${hm}`
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) })
}

/** A short stable hash (FNV-1a, base 36) for file names of kept images. */
export function hashKey(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  // A second pass over every 7th char lowers collisions on long data URLs that share a prefix.
  let g = 0x1b873593
  for (let i = s.length - 1; i >= 0; i -= 7) g = Math.imul(g ^ s.charCodeAt(i), 0x5bd1e995) >>> 0
  return h.toString(36) + g.toString(36)
}
