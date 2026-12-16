/**
 * Keeping the project gallery's index (projectIndex.ts) up to date: every chat records what its
 * session produced (debounced, only when something changed), and the Gallery can scan sessions it
 * has not seen (the recent part of each transcript, one at a time). Writes are serialized per
 * project; transcript images are saved as files once.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Artifacts } from '../artifacts/model.ts'
import { collectArtifacts } from '../artifacts/model.ts'
import { supportsProjectRoot } from '../show/answers.ts'
import { watchRenders } from '../show/renderWatch.ts'
import { SessionFollower } from '../session.ts'
import { listSessions, readTitle } from '../browser/sessions.ts'
import { rememberHome } from '../paths/context'
import { emptyIndex, INDEX_FILE, indexText, needsScan, parseIndex, recordSession, type GalleryIndex } from './projectIndex.ts'

interface Slot {
  index: GalleryIndex
  ready: boolean
  loading: Promise<void> | null
  queue: Promise<void>
  listeners: Set<() => void>
  users: number
  off: () => void
}
const slots = new Map<string, Slot>()
const keyOf = (root: string) => root.replace(/\\/g, '/').toLowerCase()
const opts = (ctx: PluginContext, root: string) => (supportsProjectRoot(ctx) ? { projectRoot: root } : undefined)

function slot(root: string): Slot {
  const k = keyOf(root)
  let s = slots.get(k)
  if (!s) slots.set(k, (s = { index: emptyIndex(), ready: false, loading: null, queue: Promise.resolve(), listeners: new Set(), users: 0, off: () => {} }))
  return s
}
const notify = (s: Slot) => {
  for (const l of [...s.listeners]) l()
}

async function read(ctx: PluginContext, root: string, s: Slot) {
  let text: string | null = null
  try {
    text = await ctx.fs.readText(INDEX_FILE, 'projectPluginLocal', opts(ctx, root))
  } catch {
    /* none yet */
  }
  s.index = parseIndex(text)
  s.ready = true
  notify(s)
}
const ensure = (ctx: PluginContext, root: string, s: Slot) => (s.ready ? Promise.resolve() : (s.loading ??= read(ctx, root, s)))

function dataUrlBytes(src: string): Uint8Array | null {
  const i = src.indexOf(',')
  if (i < 0) return null
  try {
    const bin = atob(src.slice(i + 1))
    const out = new Uint8Array(bin.length)
    for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k)
    return out
  } catch {
    return null
  }
}

/** Record a session's artifacts in its project's index (queued; a no-op when nothing changed). */
export function recordArtifacts(ctx: PluginContext, root: string, ref: { providerId: string; sessionId: string; title: string | null }, a: Pick<Artifacts, 'pages' | 'images' | 'published'>, o: { size?: number } = {}): Promise<void> {
  const s = slot(root)
  s.queue = s.queue.then(async () => {
    await ensure(ctx, root, s)
    const r = recordSession(s.index, ref, a, Date.now(), o)
    if (!r.changed) return
    for (const im of r.save) {
      const bytes = dataUrlBytes(im.src)
      if (bytes) await ctx.fs.writeBytes(im.rel, bytes, 'projectPluginLocal', opts(ctx, root)).catch(() => undefined)
    }
    s.index = r.index
    notify(s)
    await ctx.fs.writeText(INDEX_FILE, indexText(r.index), 'projectPluginLocal', opts(ctx, root)).catch(() => undefined)
  })
  return s.queue
}

/** A chat's part: record what its session produced, a few seconds after it changes. */
export function useRecordSession(ctx: PluginContext, root: string | null, ref: { providerId: string; sessionId: string; title: string | null } | null, artifacts: Artifacts | null) {
  const last = useRef('')
  useEffect(() => {
    if (!root || !ref || !artifacts || artifacts.pages.length + artifacts.images.length + artifacts.published.length === 0) return
    const sig = `${root}|${ref.sessionId}|${ref.title}|${artifacts.pages.length}|${artifacts.images.length}|${artifacts.published.length}`
    if (sig === last.current) return
    const t = window.setTimeout(() => {
      last.current = sig
      void recordArtifacts(ctx, root, ref, artifacts)
    }, 2500)
    return () => window.clearTimeout(t)
  }, [ctx, root, ref?.providerId, ref?.sessionId, ref?.title, artifacts])
}

/** The project's index, followed while mounted. */
export function useProjectIndex(ctx: PluginContext, root: string | null): GalleryIndex | null {
  const sub = useCallback(
    (l: () => void) => {
      if (!root) return () => {}
      const s = slot(root)
      s.listeners.add(l)
      if (s.users++ === 0) {
        void read(ctx, root, s)
        const o = opts(ctx, root)
        s.off = watchRenders(ctx, { scope: 'projectPluginLocal', projectRoot: o?.projectRoot ?? null, dir: 'gallery' }, (name) => {
          if (name === 'index.json') void read(ctx, root, s)
        })
      }
      return () => {
        s.listeners.delete(l)
        if (--s.users === 0) {
          s.off()
          s.off = () => {}
        }
      }
    },
    [ctx, root],
  )
  const get = useCallback(() => (root && slot(root).ready ? slot(root).index : null), [root])
  return useSyncExternalStore(sub, get)
}

/** Most sessions one scan reads. */
const SCAN_MAX = 40

/** Read the session once (its recent part, as the chat first shows it). */
function readOnce(ctx: PluginContext, ref: { providerId: string; sessionId: string; cwd: string }): Promise<Artifacts | null> {
  return new Promise((resolve) => {
    let done = false
    let f: SessionFollower | null = null
    const finish = (a: Artifacts | null) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      // Stop after the constructor returned (a cached state can arrive synchronously).
      window.setTimeout(() => f?.stop(), 0)
      resolve(a)
    }
    const timer = window.setTimeout(() => finish(null), 20_000)
    f = new SessionFollower(ctx, ref, (st) => {
      if (st.status.kind === 'live') finish(collectArtifacts(st.transcript.items))
      else if (st.status.kind === 'error') finish(null)
    })
  })
}

export interface ScanProgress {
  done: number
  total: number
  running: boolean
}

/**
 * Scan the project's sessions the index does not know (or that grew since a scan): newest first,
 * one at a time. `onProgress` follows it; `stop()` ends it after the current session.
 */
export function scanSessions(ctx: PluginContext, root: string, onProgress: (p: ScanProgress) => void): { stop: () => void; done: Promise<void> } {
  let stopped = false
  const done = (async () => {
    const s = slot(root)
    await ensure(ctx, root, s)
    const list = await listSessions(ctx, root)
    if (list.home) rememberHome(list.home)
    const todo = list.sessions.filter((x) => needsScan(s.index, x)).slice(0, SCAN_MAX)
    onProgress({ done: 0, total: todo.length, running: todo.length > 0 })
    for (let i = 0; i < todo.length && !stopped; i++) {
      const x = todo[i]
      const a = await readOnce(ctx, { providerId: x.providerId, sessionId: x.sessionId, cwd: x.cwd })
      const title = await readTitle(ctx, x).catch(() => null)
      await recordArtifacts(ctx, root, { providerId: x.providerId, sessionId: x.sessionId, title }, a ?? { pages: [], images: [], published: [] }, { size: x.size })
      onProgress({ done: i + 1, total: todo.length, running: i + 1 < todo.length && !stopped })
    }
    onProgress({ done: todo.length, total: todo.length, running: false })
  })()
  return { stop: () => void (stopped = true), done }
}
