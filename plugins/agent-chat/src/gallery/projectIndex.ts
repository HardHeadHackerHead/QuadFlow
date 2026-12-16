/**
 * The project gallery's index: which session showed which page, and the images and published
 * links of every session, so the project Gallery opens without reading transcripts. Kept in the
 * plugin's `projectPluginLocal` scope (`gallery/index.json`, machine state) and written by the chats
 * as they show sessions (and by the gallery's "Scan sessions", which reads the recent part of
 * sessions not indexed yet). Images that live only inside a transcript (data URLs: pasted
 * images, screenshots a tool returned) are kept as files next to it (`gallery/images/<hash>.<ext>`)
 * so the gallery never has to parse a transcript to show them. Pure (test/gallery.test.ts).
 */
import type { Artifacts } from '../artifacts/model.ts'
import { hashKey, type GalleryImage, type GalleryLink, type GalleryPage, type SessionRef } from './model.ts'

export const INDEX_FILE = 'gallery/index.json'
export const IMAGES_DIR = 'gallery/images'
/** Most sessions kept (the least recently updated go first). */
export const MAX_SESSIONS = 300
/** Most images / links kept per session. */
export const MAX_PER_SESSION = 120
/** Largest image kept as a file (bigger ones show from their path only, if they have one). */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export interface IndexedImage {
  key: string
  label: string
  at: number
  itemId: string
  /** An image file the agent named. */
  path?: string
  /** Kept copy inside `projectPluginLocal` (an image that was only in the transcript). */
  local?: string
}
export interface IndexedSession {
  providerId: string
  sessionId: string
  title: string | null
  /** When this entry was written (ms); the transcript's mtime then, for scans. */
  updatedAt: number
  scannedSize?: number
  pages: { id: string; at: number; itemId: string }[]
  images: IndexedImage[]
  links: { url: string; title: string; at: number; itemId: string }[]
}
export interface GalleryIndex {
  version: 1
  sessions: Record<string, IndexedSession>
}

export const emptyIndex = (): GalleryIndex => ({ version: 1, sessions: {} })
export const sessionKey = (providerId: string, sessionId: string): string => `${providerId}:${sessionId}`

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const strOr = (v: unknown, d = '') => (typeof v === 'string' ? v : d)

export function parseIndex(text: string | null | undefined): GalleryIndex {
  if (!text) return emptyIndex()
  try {
    const v = JSON.parse(text) as unknown
    if (!isObj(v) || !isObj(v.sessions)) return emptyIndex()
    const out = emptyIndex()
    for (const [k, s] of Object.entries(v.sessions)) {
      if (!isObj(s) || typeof s.providerId !== 'string' || typeof s.sessionId !== 'string') continue
      out.sessions[k] = {
        providerId: s.providerId,
        sessionId: s.sessionId,
        title: typeof s.title === 'string' ? s.title : null,
        updatedAt: num(s.updatedAt),
        ...(typeof s.scannedSize === 'number' ? { scannedSize: s.scannedSize } : {}),
        pages: (Array.isArray(s.pages) ? s.pages : []).filter(isObj).filter((p) => typeof p.id === 'string').map((p) => ({ id: p.id as string, at: num(p.at), itemId: strOr(p.itemId) })),
        images: (Array.isArray(s.images) ? s.images : [])
          .filter(isObj)
          .filter((i) => typeof i.key === 'string' && (typeof i.path === 'string' || typeof i.local === 'string'))
          .map((i) => ({ key: i.key as string, label: strOr(i.label, 'Image'), at: num(i.at), itemId: strOr(i.itemId), ...(typeof i.path === 'string' ? { path: i.path } : {}), ...(typeof i.local === 'string' ? { local: i.local } : {}) })),
        links: (Array.isArray(s.links) ? s.links : []).filter(isObj).filter((l) => typeof l.url === 'string').map((l) => ({ url: l.url as string, title: strOr(l.title, 'Artifact'), at: num(l.at), itemId: strOr(l.itemId) })),
      }
    }
    return out
  } catch {
    return emptyIndex()
  }
}

export const indexText = (ix: GalleryIndex): string => JSON.stringify(ix) + '\n'

const time = (at: string | null) => {
  const t = at ? Date.parse(at) : NaN
  return Number.isFinite(t) ? t : 0
}

/** MIME type → extension of a data URL we keep, or null. */
export function dataUrlExt(src: string): string | null {
  const m = /^data:image\/(png|jpe?g|gif|webp);base64,/i.exec(src)
  return m ? (m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase()) : null
}

/**
 * The index with one session's artifacts recorded, and the transcript images to save as files
 * (`{ rel, src }`, only ones not kept yet). Returns `changed: false` when nothing new.
 */
export function recordSession(
  ix: GalleryIndex,
  ref: { providerId: string; sessionId: string; title: string | null },
  a: Pick<Artifacts, 'pages' | 'images' | 'published'>,
  now: number = Date.now(),
  o: { size?: number } = {},
): { index: GalleryIndex; save: { rel: string; src: string }[]; changed: boolean } {
  const k = sessionKey(ref.providerId, ref.sessionId)
  const prev = ix.sessions[k]
  const save: { rel: string; src: string }[] = []
  const known = new Map((prev?.images ?? []).map((i) => [i.key, i]))
  const images: IndexedImage[] = []
  for (const im of a.images) {
    if (images.length >= MAX_PER_SESSION) break
    if (im.path) {
      const key = `p:${im.path.replace(/\\/g, '/').toLowerCase()}`
      if (!images.some((x) => x.key === key)) images.push({ key, label: im.label, at: time(im.at), itemId: im.itemId, path: im.path })
      continue
    }
    const ext = im.src ? dataUrlExt(im.src) : null
    if (!ext || im.src.length * 0.75 > MAX_IMAGE_BYTES) continue
    const key = `d:${hashKey(im.src)}`
    if (images.some((x) => x.key === key)) continue
    const local = known.get(key)?.local ?? `${IMAGES_DIR}/${key.slice(2)}.${ext}`
    if (!known.get(key)?.local) save.push({ rel: local, src: im.src })
    images.push({ key, label: im.label, at: time(im.at), itemId: im.itemId, local })
  }
  const next: IndexedSession = {
    providerId: ref.providerId,
    sessionId: ref.sessionId,
    title: ref.title ?? prev?.title ?? null,
    updatedAt: now,
    ...(o.size !== undefined ? { scannedSize: o.size } : prev?.scannedSize !== undefined ? { scannedSize: prev.scannedSize } : {}),
    pages: mergeById(prev?.pages ?? [], a.pages.map((p) => ({ id: p.id, at: time(p.at), itemId: p.itemId }))),
    images: mergeBy(prev?.images ?? [], images, (x) => x.key).slice(0, MAX_PER_SESSION),
    links: mergeBy(prev?.links ?? [], a.published.map((l) => ({ url: l.url, title: l.title, at: time(l.at), itemId: l.itemId })), (x) => x.url).slice(0, MAX_PER_SESSION),
  }
  const same = prev && JSON.stringify({ ...prev, updatedAt: 0 }) === JSON.stringify({ ...next, updatedAt: 0 })
  if (same) return { index: ix, save, changed: save.length > 0 }
  const sessions = { ...ix.sessions, [k]: next }
  const keys = Object.keys(sessions)
  if (keys.length > MAX_SESSIONS) {
    keys.sort((x, y) => sessions[x].updatedAt - sessions[y].updatedAt)
    for (const old of keys.slice(0, keys.length - MAX_SESSIONS)) delete sessions[old]
  }
  return { index: { version: 1, sessions }, save, changed: true }
}

/** Entries of `newer` first, then the ones only `older` has (a chat may show only part of a session). */
function mergeBy<T>(older: readonly T[], newer: readonly T[], key: (x: T) => string): T[] {
  const seen = new Set(newer.map(key))
  return [...newer, ...older.filter((x) => !seen.has(key(x)))]
}
const mergeById = <T extends { id: string }>(older: readonly T[], newer: readonly T[]) => mergeBy(older, newer, (x) => x.id)

const refOf = (s: IndexedSession): SessionRef => ({ providerId: s.providerId, sessionId: s.sessionId, title: s.title })

/** page id → the session that showed it (the most recently indexed one). */
export function pageSessions(ix: GalleryIndex): Map<string, { session: SessionRef; itemId: string }> {
  const out = new Map<string, { session: SessionRef; itemId: string }>()
  const list = Object.values(ix.sessions).sort((a, b) => a.updatedAt - b.updatedAt)
  for (const s of list) for (const p of s.pages) out.set(p.id, { session: refOf(s), itemId: p.itemId })
  return out
}

/** Every image of the project, newest first (one per key). */
export function indexImages(ix: GalleryIndex): GalleryImage[] {
  const seen = new Set<string>()
  const out: GalleryImage[] = []
  for (const s of Object.values(ix.sessions)) {
    for (const i of s.images) {
      if (seen.has(i.key)) continue
      seen.add(i.key)
      out.push({ key: i.key, src: '', path: i.path, local: i.local, label: i.label, at: i.at || s.updatedAt, itemId: i.itemId, session: refOf(s) })
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Every published link of the project, newest first. */
export function indexLinks(ix: GalleryIndex): GalleryLink[] {
  const seen = new Set<string>()
  const out: GalleryLink[] = []
  for (const s of Object.values(ix.sessions)) {
    for (const l of s.links) {
      if (seen.has(l.url)) continue
      seen.add(l.url)
      out.push({ url: l.url, title: l.title, at: l.at || s.updatedAt, itemId: l.itemId, session: refOf(s) })
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Does a session need a scan (not indexed, or its transcript grew since)? */
export function needsScan(ix: GalleryIndex, s: { providerId: string; sessionId: string; size: number }): boolean {
  const e = ix.sessions[sessionKey(s.providerId, s.sessionId)]
  return !e || (e.scannedSize !== undefined && e.scannedSize < s.size)
}

/** The project's pages as the gallery lists them: every render, its session when indexed. */
export function withSessions(pages: readonly GalleryPage[], ix: GalleryIndex): GalleryPage[] {
  const by = pageSessions(ix)
  return pages.map((p) => {
    const s = by.get(p.id)
    return s ? { ...p, session: s.session, itemId: s.itemId } : p
  })
}
