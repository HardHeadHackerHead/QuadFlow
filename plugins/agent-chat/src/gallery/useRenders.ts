/**
 * The renders folder of a project as the galleries need it: every page, its title and revision
 * (meta), and its state (answered / draft / waiting, feedback, live). One `fs.list` plus the small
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
  /** `<id>` → the modifiedAt its side files were read at. */
  readAt: Map<string, number>
  meta: Map<string, PageMeta>
  status: Map<string, PageStatus>
  loading: boolean
  again: boolean
}

const caches = new Map<string, Cache>()
const EMPTY: RendersState = { ready: false, files: [], meta: new Map(), status: new Map() }
const keyOf = (root: string | null) => (root ?? '').replace(/\\/g, '/').toLowerCase()

async function readOpt(ctx: PluginContext, rel: string, o: { projectRoot: string } | undefined): Promise<string | null> {
  try {
    return await ctx.fs.readText(rel, 'projectPluginLocal', o)
  } catch {
    return null
  }
}

async function load(ctx: PluginContext, root: string | null, c: Cache) {
  if (c.loading) {
    c.again = true
    return
  }
  c.loading = true
  try {
    const o = root && supportsProjectRoot(ctx) ? { projectRoot: root } : undefined
    const entries = await ctx.fs.list(RENDERS_DIR, 'projectPluginLocal', o).catch(() => [])
    const files = readRendersListing(entries)
    const todo = files.filter((f) => c.readAt.get(f.id) !== f.modifiedAt)
    for (let i = 0; i < todo.length; i += 16) {
      await Promise.all(
        todo.slice(i, i + 16).map(async (f) => {
          const base = `${RENDERS_DIR}/${f.id}`
          const [meta, answer, waiting, feedback] = await Promise.all([
            f.meta ? readOpt(ctx, `${base}.meta.json`, o) : null,
            f.answer ? readOpt(ctx, `${base}.answer.json`, o) : null,
            f.waiting ? readOpt(ctx, `${base}.waiting.json`, o) : null,
            f.feedback ? readOpt(ctx, `${base}.feedback.json`, o) : null,
          ])
          const m = parseMeta(meta)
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
          c.readAt.set(f.id, f.modifiedAt)
        }),
      )
    }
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
  if (!c) caches.set(k, (c = { state: EMPTY, listeners: new Set(), users: 0, off: () => {}, timer: 0, readAt: new Map(), meta: new Map(), status: new Map(), loading: false, again: false }))
  const cache = c
  cache.listeners.add(l)
  if (cache.users++ === 0) {
    void load(ctx, root, cache)
    const o = root && supportsProjectRoot(ctx) ? root : null
    cache.off = watchRenders(ctx, { scope: 'projectPluginLocal', projectRoot: o, dir: RENDERS_DIR }, () => {
      window.clearTimeout(cache.timer)
      cache.timer = window.setTimeout(() => void load(ctx, root, cache), 400)
    })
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
