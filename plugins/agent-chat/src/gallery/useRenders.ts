/**
 * The pages of a project as the galleries need it: every page, its title and revision (meta), and
 * its state (answered / draft / waiting, feedback, live). Pages live in the app-wide store
 * (`pluginData renders/`, store.ts; a page belongs to the project its meta names) and, shown by
 * 0.5, in the project's own `projectPluginLocal renders/`. One `fs.list` per folder plus the small
 * side files that exist, re-read only when their time changed; followed with the shared watcher.
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { answerState, isWaitingLive, parseAnswerFile, parseWaiting } from '../show/answer.ts'
import { supportsProjectRoot } from '../show/answers.ts'
import { RENDERS_DIR } from '../show/detect.ts'
import { parseFeedback } from '../show/feedback.ts'
import { parseMeta, type PageMeta } from '../show/live.ts'
import { watchRenders } from '../show/renderWatch.ts'
import { sameProject, STORE_SCOPE } from '../show/store.ts'
import { NO_STATUS, readRendersListing, type PageStatus, type RenderFiles } from './model.ts'

export interface RendersState {
  ready: boolean
  files: RenderFiles[]
  meta: ReadonlyMap<string, PageMeta>
  status: ReadonlyMap<string, PageStatus>
}

interface Cache {
  state: RendersState
  listeners: Set<() => void>
  users: number
  off: () => void
  timer: number
  /** `<scope>:<id>` → the modifiedAt its side files were read at. */
  readAt: Map<string, number>
  /** Store pages (by id) that belong to this project. */
  mine: Map<string, boolean>
  meta: Map<string, PageMeta>
  status: Map<string, PageStatus>
  loading: boolean
  again: boolean
}

const caches = new Map<string, Cache>()
const EMPTY: RendersState = { ready: false, files: [], meta: new Map(), status: new Map() }
const keyOf = (root: string | null) => (root ?? '').replace(/\\/g, '/').toLowerCase()

type Scope = typeof STORE_SCOPE | 'projectPluginLocal'

async function readOpt(ctx: PluginContext, rel: string, scope: Scope, o: { projectRoot: string } | undefined): Promise<string | null> {
  try {
    return await ctx.fs.readText(rel, scope, o)
  } catch {
    return null
  }
}

/** Read the side files of the pages in one folder whose time changed; returns its pages. */
async function readFolder(ctx: PluginContext, c: Cache, scope: Scope, o: { projectRoot: string } | undefined, belongs: ((m: PageMeta | null) => boolean) | null): Promise<RenderFiles[]> {
  const entries = await ctx.fs.list(RENDERS_DIR, scope, o).catch(() => [])
  const files = readRendersListing(entries)
  const todo = files.filter((f) => c.readAt.get(`${scope}:${f.id}`) !== f.modifiedAt)
  for (let i = 0; i < todo.length; i += 16) {
    await Promise.all(
      todo.slice(i, i + 16).map(async (f) => {
        const base = `${RENDERS_DIR}/${f.id}`
        const m = parseMeta(f.meta ? await readOpt(ctx, `${base}.meta.json`, scope, o) : null)
        if (belongs) {
          const own = belongs(m)
          c.mine.set(f.id, own)
          if (!own) {
            c.readAt.set(`${scope}:${f.id}`, f.modifiedAt)
            return
          }
        }
        const [answer, waiting, feedback] = await Promise.all([
          f.answer ? readOpt(ctx, `${base}.answer.json`, scope, o) : null,
          f.waiting ? readOpt(ctx, `${base}.waiting.json`, scope, o) : null,
          f.feedback ? readOpt(ctx, `${base}.feedback.json`, scope, o) : null,
        ])
        if (m) c.meta.set(f.id, m)
        else c.meta.delete(f.id)
        c.status.set(f.id, {
          ...NO_STATUS,
          answer: answerState(parseAnswerFile(answer)),
          waiting: isWaitingLive(parseWaiting(waiting), Date.now()),
          feedback: parseFeedback(feedback)?.rating ?? null,
          revision: m?.revision ?? 1,
          live: (m?.revision ?? 1) > 1 || f.data,
        })
        c.readAt.set(`${scope}:${f.id}`, f.modifiedAt)
      }),
    )
  }
  return belongs ? files.filter((f) => c.mine.get(f.id)) : files
}

async function load(ctx: PluginContext, root: string | null, c: Cache) {
  if (c.loading) {
    c.again = true
    return
  }
  c.loading = true
  try {
    const o = root && supportsProjectRoot(ctx) ? { projectRoot: root } : undefined
    // The store's pages of this project (no project: the pages shown outside any project).
    const store = await readFolder(ctx, c, STORE_SCOPE, undefined, (m) => (root ? sameProject(m?.projectRoot, root) : !!m && m.projectRoot === null))
    const legacy = root ? await readFolder(ctx, c, 'projectPluginLocal', o, null) : []
    const seen = new Set(store.map((f) => f.id))
    const files = [...store, ...legacy.filter((f) => !seen.has(f.id))].sort((a, b) => b.modifiedAt - a.modifiedAt || (a.id < b.id ? 1 : -1))
    c.state = { ready: true, files, meta: new Map(c.meta), status: new Map(c.status) }
    for (const l of [...c.listeners]) l()
  } finally {
    c.loading = false
    if (c.again) {
      c.again = false
      void load(ctx, root, c)
    }
  }
}

function follow(ctx: PluginContext, root: string | null, l: () => void): () => void {
  const k = keyOf(root)
  let c = caches.get(k)
  if (!c) caches.set(k, (c = { state: EMPTY, listeners: new Set(), users: 0, off: () => {}, timer: 0, readAt: new Map(), mine: new Map(), meta: new Map(), status: new Map(), loading: false, again: false }))
  const cache = c
  cache.listeners.add(l)
  if (cache.users++ === 0) {
    void load(ctx, root, cache)
    const o = root && supportsProjectRoot(ctx) ? root : null
    const again = () => {
      window.clearTimeout(cache.timer)
      cache.timer = window.setTimeout(() => void load(ctx, root, cache), 400)
    }
    const offStore = watchRenders(ctx, { scope: STORE_SCOPE, projectRoot: null, dir: RENDERS_DIR }, again)
    const offLegacy = root ? watchRenders(ctx, { scope: 'projectPluginLocal', projectRoot: o, dir: RENDERS_DIR }, again) : () => {}
    cache.off = () => {
      offStore()
      offLegacy()
    }
  }
  return () => {
    cache.listeners.delete(l)
    if (--cache.users === 0) {
      cache.off()
      cache.off = () => {}
      window.clearTimeout(cache.timer)
    }
  }
}

/** The renders folder of the project at `root`, followed while mounted. */
export function useRenders(ctx: PluginContext | undefined, root: string | null, enabled = true): RendersState {
  const sub = useCallback((l: () => void) => (ctx && enabled ? follow(ctx, root, l) : () => {}), [ctx, root, enabled])
  const get = useCallback(() => (ctx && enabled ? (caches.get(keyOf(root))?.state ?? EMPTY) : EMPTY), [ctx, root, enabled])
  return useSyncExternalStore(sub, get)
}
