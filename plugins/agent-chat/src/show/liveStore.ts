/**
 * The chat side of live pages (live.ts): per render its revision (`renders/<id>.meta.json`, bumped
 * by `quadflow show update`) and its pushed data (`renders/<id>.data.json`, `quadflow show data`).
 * Shared by every view of the page (the chat card, its fullscreen copy, popped-out tiles, gallery
 * thumbnails): a new revision makes them reload the page in place, new data is posted to their
 * frames without a reload (`qf:data`).
 */
import type { PluginContext } from '@quadflow/plugin-api'
import type { AnswerLocation } from './answer.ts'
import { broadcast } from './answers.ts'
import { parseDataFile, parseMeta } from './live.ts'
import { watchRenders } from './renderWatch.ts'

export interface LiveSnapshot {
  /** The page's revision (1 = as first shown). */
  revision: number
  /** When the page was last replaced (ISO), or '' when never. */
  updatedAt: string
  /** The pushed data, or null. */
  data: unknown
  dataRevision: number
  /** When data was last pushed (ISO), or ''. */
  dataAt: string
}

interface Entry {
  ctx: PluginContext
  loc: AnswerLocation
  snap: LiveSnapshot
  listeners: Set<() => void>
  users: number
  off: () => void
}

const entries = new Map<string, Entry>()
const EMPTY: LiveSnapshot = { revision: 1, updatedAt: '', data: null, dataRevision: 0, dataAt: '' }

const opts = (loc: AnswerLocation) => (loc.projectRoot ? { projectRoot: loc.projectRoot } : undefined)

async function read(e: Entry, rel: string): Promise<string | null> {
  try {
    const st = await e.ctx.fs.stat(rel, e.loc.scope, opts(e.loc))
    if (!st || st.kind !== 'file') return null
    return await e.ctx.fs.readText(rel, e.loc.scope, opts(e.loc))
  } catch {
    return null
  }
}

function set(e: Entry, patch: Partial<LiveSnapshot>) {
  e.snap = { ...e.snap, ...patch }
  for (const l of [...e.listeners]) l()
}

async function readMeta(id: string, e: Entry) {
  const m = parseMeta(await read(e, `${e.loc.dir}/${id}.meta.json`))
  if (m && m.revision !== e.snap.revision) set(e, { revision: m.revision, updatedAt: m.revision > 1 ? m.updatedAt : '' })
  // `show data` records its revision in the meta too (0.6): read data the watcher may have missed.
  if (m && (m.dataRevision ?? 0) > e.snap.dataRevision) await readData(id, e)
}

async function readData(id: string, e: Entry) {
  const f = parseDataFile(await read(e, `${e.loc.dir}/${id}.data.json`))
  if (!f || f.revision === e.snap.dataRevision) return
  set(e, { data: f.data, dataRevision: f.revision, dataAt: f.updatedAt })
  broadcast(id, { type: 'data', data: f.data })
}

/** Follow a render's revision and data while a view shows it. `ready` resolves once both were read. */
export function attachLive(ctx: PluginContext, id: string, loc: AnswerLocation): { detach: () => void; ready: Promise<void> } {
  let e = entries.get(id)
  if (!e) {
    const entry: Entry = { ctx, loc, snap: kept.get(id) ?? EMPTY, listeners: new Set(), users: 0, off: () => {} }
    entry.off = watchRenders(ctx, { scope: loc.scope, projectRoot: loc.projectRoot, dir: loc.dir }, (name) => {
      if (name === `${id}.meta.json`) void readMeta(id, entry)
      else if (name === `${id}.data.json`) void readData(id, entry)
    })
    entries.set(id, entry)
    e = entry
  }
  e.users++
  const x = e
  const ready = Promise.all([readMeta(id, x), readData(id, x)]).then(() => undefined)
  return {
    ready,
    detach: () => {
      x.users--
      if (x.users > 0) return
      // Keep what was read (a remount starts with it), stop watching.
      x.off()
      x.off = () => {}
      entries.delete(id)
      kept.set(id, x.snap)
    },
  }
}

/** Snapshots of renders no view shows now (a remount, e.g. after a project switch, starts from them). */
const kept = new Map<string, LiveSnapshot>()

/** Has the revision of `id` been read (by a view now or earlier)? */
export const liveKnown = (id: string): boolean => entries.has(id) || kept.has(id)

export function liveSnapshot(id: string): LiveSnapshot {
  return entries.get(id)?.snap ?? kept.get(id) ?? EMPTY
}

export function subscribeLive(id: string, l: () => void): () => void {
  const e = entries.get(id)
  if (!e) return () => {}
  e.listeners.add(l)
  return () => e.listeners.delete(l)
}

/** The page's current revision (1 when unknown). */
export const revisionOf = (id: string): number => liveSnapshot(id).revision
