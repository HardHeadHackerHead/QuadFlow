/**
 * The chat side of page answers: one entry per render, shared by every frame that shows it (the
 * card and its fullscreen copy) and kept across remounts (a project switch remounts the chat).
 *
 * Drafts are written 300 ms after the last change and flushed when the card unmounts or the
 * project changes; submits and skips are written at once. Hosts before plugin API 1.11 write only
 * to the active project: a write for a card of another project is held until that project is open
 * again. The answer / waiting files are re-read when they change on disk (the agent's
 * `show answer --wait` writes the waiting marker).
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { watchRenders } from './renderWatch.ts'
import { revisionOf } from './liveStore.ts'
import {
  answerLocation,
  apiAtLeast,
  isWaitingLive,
  nextAnswer,
  parseAnswerFile,
  parseWaiting,
  sameRoot,
  type AnswerFile,
  type AnswerLocation,
  type AnswerStatus,
  type WaitingMarker,
} from './answer.ts'
import type { PageAnswer } from './page.ts'

export const DRAFT_DEBOUNCE_MS = 300
/** How often a shown waiting marker is re-checked (its process may have been killed). */
const WAIT_RECHECK_MS = 5000

export interface AnswerSnapshot {
  file: AnswerFile | null
  /** The answer file was read (or there is none). */
  ready: boolean
  /** A live waiting marker: an agent runs `show answer <id> --wait`. */
  waiting: WaitingMarker | null
  /** The user clicked Edit answer (until the next submit / skip). */
  editing: boolean
  /** The page collects input (a form or the `qf` API). */
  usesAnswers: boolean
  /** The user dismissed "Tell the agent" for the current answer (a new submit offers it again). */
  tellDismissed: boolean
  /** A waiting marker was live when the current answer was submitted / skipped (it went to that agent). */
  waitedAtSubmit: boolean
  /** A save failed: why. */
  error: string | null
  readOnly: string | null
  /** A write waits until the card's project is open again. */
  held: boolean
}

interface Pending {
  status: AnswerStatus
  data: unknown
  resolve: ((r: SaveAck) => void)[]
}

export interface SaveAck {
  ok: boolean
  error?: string
  answer?: PageAnswer | null
}

interface Entry {
  id: string
  ctx: PluginContext
  loc: AnswerLocation
  snap: AnswerSnapshot
  scrollY: number
  /** The step each step-by-step form showed (restored after `show update` reloads the page). */
  steps: number[] | null
  pending: Pending | null
  timer: number
  listeners: Set<() => void>
  /** Frames showing it: post `answer` updates to the others. */
  frames: Set<(m: Record<string, unknown>) => void>
  recheck: number
}

const entries = new Map<string, Entry>()

const EMPTY: Omit<AnswerSnapshot, 'readOnly'> = { file: null, ready: false, waiting: null, editing: false, usesAnswers: false, tellDismissed: false, waitedAtSubmit: false, error: null, held: false }

/** Does this host take an explicit `projectRoot` for fs calls (plugin API 1.11)? */
export const supportsProjectRoot = (ctx: PluginContext): boolean => apiAtLeast(ctx.api?.version, '1.11.0')

const fsOpts = (loc: AnswerLocation) => (loc.projectRoot ? { projectRoot: loc.projectRoot } : undefined)
const answerPath = (e: Entry) => `${e.loc.dir}/${e.id}.answer.json`
const waitingPath = (e: Entry) => `${e.loc.dir}/${e.id}.waiting.json`

function set(e: Entry, patch: Partial<AnswerSnapshot>) {
  e.snap = { ...e.snap, ...patch }
  for (const l of e.listeners) l()
}

export const pageAnswer = (f: AnswerFile | null): PageAnswer | null => (f ? { status: f.status, revision: f.revision, data: f.data } : null)

async function readText(e: Entry, rel: string): Promise<string | null> {
  try {
    const st = await e.ctx.fs.stat(rel, e.loc.scope, fsOpts(e.loc))
    if (!st || st.kind !== 'file') return null
    return await e.ctx.fs.readText(rel, e.loc.scope, fsOpts(e.loc))
  } catch {
    return null
  }
}

/** Live attention items of this plugin by item id (the CLI sets one per waiting render). */
async function liveWaitIds(ctx: PluginContext): Promise<Set<string> | null> {
  if (!ctx.api.has('notifications.projectAttention')) return null
  try {
    return new Set((await ctx.notifications.projectAttentionList()).map((i) => i.id))
  } catch {
    return null
  }
}

async function refresh(e: Entry, what: { answer?: boolean; waiting?: boolean } = { answer: true, waiting: true }) {
  if (what.answer) {
    const f = parseAnswerFile(await readText(e, answerPath(e)))
    // A pending write is newer than the file.
    if (!e.pending && (f?.revision ?? 0) !== (e.snap.file?.revision ?? 0)) {
      set(e, { file: f, ready: true, usesAnswers: e.snap.usesAnswers || !!f })
      for (const post of e.frames) post({ type: 'answer', answer: pageAnswer(f), editing: e.snap.editing || f?.status === 'draft' })
    } else if (!e.snap.ready) set(e, { ready: true, usesAnswers: e.snap.usesAnswers || !!f, file: e.snap.file ?? f })
  }
  if (what.waiting) {
    const m = parseWaiting(await readText(e, waitingPath(e)))
    let live = isWaitingLive(m, Date.now())
    // The CLI also sets an attention item that ends with its process (`m.attention`): without
    // it the marker is stale once the command was killed, even before it expires.
    if (live && m?.attention) {
      const ids = await liveWaitIds(e.ctx)
      live = isWaitingLive(m, Date.now(), () => (ids ? ids.has(e.id) : undefined))
    }
    const waiting = live ? m : null
    if (JSON.stringify(waiting) !== JSON.stringify(e.snap.waiting)) set(e, { waiting, usesAnswers: e.snap.usesAnswers || !!waiting })
    window.clearTimeout(e.recheck)
    if (waiting) e.recheck = window.setTimeout(() => void refresh(e, { waiting: true }), WAIT_RECHECK_MS)
  }
}

// ---- watching the renders folder (one watcher per scope / project, renderWatch.ts) ------------

function startWatch(e: Entry): () => void {
  return watchRenders(e.ctx, { scope: e.loc.scope, projectRoot: e.loc.projectRoot, dir: e.loc.dir }, (name) => {
    if (name === `${e.id}.answer.json`) void refresh(e, { answer: true })
    else if (name === `${e.id}.waiting.json`) void refresh(e, { waiting: true })
  })
}

// ---- project changes: flush held writes ---------------------------------------------------------

const projectSubs = new WeakSet<PluginContext>()

function followProject(ctx: PluginContext) {
  if (projectSubs.has(ctx)) return
  projectSubs.add(ctx)
  ctx.project.onDidChange(() => {
    for (const e of entries.values()) if (e.ctx === ctx && e.pending) void flush(e.id)
  })
}

// ---- the API the card uses ------------------------------------------------------------------------

/**
 * The entry for a render (created on first use; `loc` is fixed once known). `ready` resolves once
 * the saved answer was read: show the page only then, so it starts with it.
 */
export function attach(
  ctx: PluginContext,
  id: string,
  file: string | null,
  loaded: { scope: string; rel: string },
  env: { projectRoot: string | null },
): { detach: () => void; ready: Promise<void> } {
  let e = entries.get(id)
  if (!e) {
    const loc = answerLocation(file, loaded, env, supportsProjectRoot(ctx))
    e = { id, ctx, loc, snap: { ...EMPTY, readOnly: loc.readOnly }, scrollY: 0, steps: null, pending: null, timer: 0, listeners: new Set(), frames: new Set(), recheck: 0 }
    entries.set(id, e)
    followProject(ctx)
  }
  const stopWatch = startWatch(e)
  const ready = refresh(e).catch(() => undefined)
  return {
    detach: () => {
      stopWatch()
      void flush(id)
    },
    ready,
  }
}

export function snapshot(id: string): AnswerSnapshot | null {
  return entries.get(id)?.snap ?? null
}

export function subscribe(id: string, l: () => void): () => void {
  const e = entries.get(id)
  if (!e) return () => {}
  e.listeners.add(l)
  return () => e.listeners.delete(l)
}

/** A frame showing the render: receives `answer` messages caused by other frames / the disk. */
export function addFrame(id: string, post: (m: Record<string, unknown>) => void): () => void {
  const e = entries.get(id)
  if (!e) return () => {}
  e.frames.add(post)
  return () => e.frames.delete(post)
}

export function getScroll(id: string): number {
  return entries.get(id)?.scrollY ?? 0
}
export function setScroll(id: string, y: number) {
  const e = entries.get(id)
  if (e) e.scrollY = y
}

export function getSteps(id: string): number[] | null {
  return entries.get(id)?.steps ?? null
}
export function setSteps(id: string, steps: number[]) {
  const e = entries.get(id)
  if (e) e.steps = steps
}

/** Post a message to every frame showing the render (live data). */
export function broadcast(id: string, m: Record<string, unknown>) {
  const e = entries.get(id)
  if (e) for (const post of e.frames) post(m)
}

/** Where the render's files are (for live updates), once a card attached it. */
export function locationOf(id: string): AnswerLocation | null {
  return entries.get(id)?.loc ?? null
}

export function markUsesAnswers(id: string) {
  const e = entries.get(id)
  if (e && !e.snap.usesAnswers) set(e, { usesAnswers: true })
}

/** Save from a page (`from`: the frame that sent it, which gets the ack instead of an update). */
export function save(id: string, status: AnswerStatus, data: unknown, from?: (m: Record<string, unknown>) => void): Promise<SaveAck> {
  const e = entries.get(id)
  if (!e) return Promise.resolve({ ok: false, error: 'This page is not ready yet.' })
  if (e.loc.readOnly) return Promise.resolve({ ok: false, error: e.loc.readOnly })
  // Check the size now (the write may be later).
  const check = nextAnswer(e.snap.file, status, data, new Date(), revisionOf(id))
  if (!check.ok) {
    set(e, { error: check.error })
    return Promise.resolve({ ok: false, error: check.error })
  }
  return new Promise<SaveAck>((resolve) => {
    const prev = e.pending
    e.pending = { status, data, resolve: [...(prev?.resolve ?? []), resolve] }
    window.clearTimeout(e.timer)
    if (status === 'draft') e.timer = window.setTimeout(() => void flush(id, from), DRAFT_DEBOUNCE_MS)
    else void flush(id, from)
  })
}

/** Write the pending save now (unless the card's project is not open on an older host). */
export async function flush(id: string, from?: (m: Record<string, unknown>) => void): Promise<void> {
  const e = entries.get(id)
  if (!e?.pending) return
  window.clearTimeout(e.timer)
  if (e.loc.guardRoot && !sameRoot(e.ctx.project.current()?.root, e.loc.guardRoot)) {
    // Another project is open: writing now would land in its folder. Wait until we are back.
    if (!e.snap.held) set(e, { held: true })
    return
  }
  const p = e.pending
  e.pending = null
  const next = nextAnswer(e.snap.file, p.status, p.data, new Date(), revisionOf(id))
  if (!next.ok) {
    set(e, { error: next.error, held: false })
    for (const r of p.resolve) r({ ok: false, error: next.error })
    return
  }
  try {
    await e.ctx.fs.writeText(answerPath(e), next.text, e.loc.scope, fsOpts(e.loc))
  } catch (err) {
    const error = `The answer could not be saved: ${err instanceof Error ? err.message : String(err)}`
    set(e, { error, held: false })
    for (const r of p.resolve) r({ ok: false, error })
    return
  }
  const final = p.status !== 'draft'
  set(e, {
    file: next.file,
    ready: true,
    usesAnswers: true,
    error: null,
    held: false,
    editing: final ? false : e.snap.editing,
    tellDismissed: final ? false : e.snap.tellDismissed,
    waitedAtSubmit: final ? !!e.snap.waiting : e.snap.waitedAtSubmit,
  })
  const answer = pageAnswer(next.file)
  for (const r of p.resolve) r({ ok: true, answer })
  for (const post of e.frames) if (post !== from) post({ type: 'answer', answer, editing: e.snap.editing })
}

/** Write every pending save (window closing). */
export function flushAll() {
  for (const id of entries.keys()) void flush(id)
}

/** Edit answer: open a submitted / skipped answer for changes in every frame. */
export function startEditing(id: string) {
  const e = entries.get(id)
  if (!e) return
  set(e, { editing: true })
  for (const post of e.frames) post({ type: 'edit' })
}

/** Skip from the card (same as `qf.skip()` in the page). */
export function skip(id: string) {
  return save(id, 'declined', null)
}

export function dismissTell(id: string) {
  const e = entries.get(id)
  if (e) set(e, { tellDismissed: true })
}

/** Reveal-page command target: the card scrolls to itself when it mounts or is mounted. */
let focusId: string | null = null
const focusListeners = new Set<(id: string) => void>()
export function requestFocus(id: string) {
  focusId = id
  for (const l of focusListeners) l(id)
}
/** The page a reveal is waiting for (a chat that opens now scrolls to it). */
export const pendingFocus = (): string | null => focusId
export function takeFocus(id: string): boolean {
  if (focusId !== id) return false
  focusId = null
  return true
}
export function onFocusRequest(l: (id: string) => void): () => void {
  focusListeners.add(l)
  return () => focusListeners.delete(l)
}

if (typeof window !== 'undefined') window.addEventListener('beforeunload', flushAll)
