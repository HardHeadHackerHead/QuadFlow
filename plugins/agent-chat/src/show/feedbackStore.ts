/**
 * The chat side of page feedback (feedback.ts): read and write a render's entry, shared by every
 * card that shows it. The entry goes to the plugin's app-wide data (`pluginData feedback/…`, the
 * index `quadflow show feedback` lists) and next to the render (`renders/<id>.feedback.json`)
 * when the chat can write there. Nothing here talks to the agent.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { answerLocation, sameRoot, type AnswerLocation } from './answer.ts'
import { supportsProjectRoot } from './answers.ts'
import { entryText, feedbackRelPath, indexRelPath, makeFeedback, parseFeedback, type FeedbackEntry, type FeedbackRating } from './feedback.ts'

export interface FeedbackTarget {
  id: string
  title: string
  /** The absolute path the command printed, and where the chat read the page. */
  file: string | null
  loaded: { scope: string; rel: string }
  projectRoot: string | null
  agent: { providerId: string | null; sessionId: string | null }
}

interface Slot {
  entry: FeedbackEntry | null
  ready: boolean
  listeners: Set<() => void>
  loading?: Promise<void>
}
const slots = new Map<string, Slot>()
const slot = (id: string): Slot => {
  let s = slots.get(id)
  if (!s) slots.set(id, (s = { entry: null, ready: false, listeners: new Set() }))
  return s
}
const notify = (s: Slot) => {
  for (const l of s.listeners) l()
}

function where(ctx: PluginContext, t: FeedbackTarget): { loc: AnswerLocation; root: string | null } {
  const loc = answerLocation(t.file, t.loaded, { projectRoot: t.projectRoot }, supportsProjectRoot(ctx))
  return { loc, root: loc.projectRoot ?? t.projectRoot }
}

export function subscribeFeedback(id: string, l: () => void): () => void {
  const s = slot(id)
  s.listeners.add(l)
  return () => s.listeners.delete(l)
}
export const feedbackOf = (id: string): FeedbackEntry | null => slot(id).entry

/** Read the saved entry once (the app-wide index has every rating). */
export function loadFeedback(ctx: PluginContext, t: FeedbackTarget): Promise<void> {
  const s = slot(t.id)
  if (s.ready) return Promise.resolve()
  if (!s.loading)
    s.loading = (async () => {
      const { root } = where(ctx, t)
      try {
        const st = await ctx.fs.stat(indexRelPath(root, t.id), 'pluginData')
        if (st && st.kind === 'file') s.entry = parseFeedback(await ctx.fs.readText(indexRelPath(root, t.id), 'pluginData'))
      } catch {
        /* none yet */
      }
      s.ready = true
      notify(s)
    })()
  return s.loading
}

/** Rate the page (or change the note); `rating: null` removes the feedback. */
export async function saveFeedback(ctx: PluginContext, t: FeedbackTarget, rating: FeedbackRating | null, o: { note?: string; answer: string }): Promise<void> {
  const s = slot(t.id)
  const { loc, root } = where(ctx, t)
  const opts = loc.projectRoot ? { projectRoot: loc.projectRoot } : undefined
  // Next to the render only where the chat can write (not a read-only worktree page, and on hosts
  // before API 1.11 only while that project is the active one).
  const local = !loc.readOnly && (!loc.guardRoot || sameRoot(ctx.project.current()?.root, loc.guardRoot)) && loc.scope === 'projectPluginLocal'
  const localPath = feedbackRelPath(loc.dir, t.id)
  if (rating === null) {
    s.entry = null
    notify(s)
    await ctx.fs.remove(indexRelPath(root, t.id), 'pluginData').catch(() => undefined)
    if (local) await (opts ? ctx.fs.remove(localPath, 'projectPluginLocal', opts) : ctx.fs.remove(localPath, 'projectPluginLocal')).catch(() => undefined)
    return
  }
  const entry = makeFeedback(s.entry, { id: t.id, title: t.title, rating, note: o.note, projectRoot: root, render: t.loaded, file: t.file, agent: t.agent, answer: o.answer })
  s.entry = entry
  notify(s)
  const text = entryText(entry)
  await ctx.fs.writeText(indexRelPath(root, t.id), text, 'pluginData')
  if (local) await (opts ? ctx.fs.writeText(localPath, text, 'projectPluginLocal', opts) : ctx.fs.writeText(localPath, text, 'projectPluginLocal')).catch(() => undefined)
}
