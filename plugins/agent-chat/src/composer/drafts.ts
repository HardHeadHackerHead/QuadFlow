/**
 * The composer's unsent draft per chat, so a remount (a project switch and back, closing and
 * reopening the chat view) gives back what was typed: the text, the caret, the @file chips and the
 * attached images. Keyed by the chat's terminal (a chat's session id changes on /clear and is not
 * known for a new chat; the terminal is the composer's owner).
 *
 * Kept in memory for the plugin's lifetime (with the attached images) and in the plugin's global
 * storage (text, caret and @file chips; images only live in memory), written 500 ms after the last
 * change. Sending clears it. The model is pure (test/composer-drafts.test.ts).
 */
import type { JsonValue, PluginContext } from '@quadflow/plugin-api'

export interface DraftFile {
  id: string
  path: string
  name: string
  dir?: boolean
}
/** An attached image (kept in memory only: its bytes and thumbnail URL ride along). */
export interface DraftImage {
  id: string
}
export interface Draft<I extends DraftImage = DraftImage> {
  text: string
  caret: number
  files: DraftFile[]
  images: I[]
  /** When it was last changed (ms). */
  at: number
}

export const DRAFTS_KEY = 'composerDrafts'
/** Most chats with a draft kept (the oldest go first). */
export const MAX_DRAFTS = 100
/** Longest draft text kept in storage. */
export const MAX_DRAFT_CHARS = 100_000

export interface DraftStore {
  version: 1
  drafts: Record<string, Draft>
}
export const EMPTY_DRAFTS: DraftStore = { version: 1, drafts: {} }

export const isEmptyDraft = (d: Pick<Draft, 'text' | 'files' | 'images'> | null | undefined): boolean => !d || (d.text.trim() === '' && d.files.length === 0 && d.images.length === 0)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string'

function parseDraft(v: unknown): Draft | null {
  if (!isObj(v) || !str(v.text)) return null
  const files = (Array.isArray(v.files) ? v.files : []).filter(isObj).filter((f) => str(f.id) && str(f.path) && str(f.name)).map((f) => ({ id: f.id as string, path: f.path as string, name: f.name as string, ...(f.dir === true ? { dir: true } : {}) }))
  const text = v.text.slice(0, MAX_DRAFT_CHARS)
  const caret = typeof v.caret === 'number' && Number.isFinite(v.caret) ? Math.max(0, Math.min(text.length, Math.floor(v.caret))) : text.length
  const d: Draft = { text, caret, files, images: [], at: typeof v.at === 'number' ? v.at : 0 }
  return isEmptyDraft(d) ? null : d
}

export function parseDrafts(v: unknown): DraftStore {
  if (!isObj(v) || !isObj(v.drafts)) return EMPTY_DRAFTS
  const drafts: Record<string, Draft> = {}
  for (const [k, d] of Object.entries(v.drafts)) {
    const p = parseDraft(d)
    if (p) drafts[k] = p
  }
  return { version: 1, drafts }
}

/** What goes to storage: text, caret and chips (no images); nothing for an empty draft. */
export function storable(d: Draft): Draft | null {
  const s: Draft = { text: d.text.slice(0, MAX_DRAFT_CHARS), caret: Math.min(d.caret, MAX_DRAFT_CHARS), files: d.files.map((f) => ({ ...f })), images: [], at: d.at }
  return isEmptyDraft(s) ? null : s
}

/** The store with `key`'s draft set (null / empty: removed); the newest last, at most `max`. */
export function rememberDraft(store: DraftStore, key: string, d: Draft | null, max = MAX_DRAFTS): DraftStore {
  const drafts: Record<string, Draft> = {}
  const keys = Object.keys(store.drafts).filter((k) => k !== key)
  const s = d ? storable(d) : null
  for (const k of keys.slice(Math.max(0, keys.length - (s ? max - 1 : max)))) drafts[k] = store.drafts[k]
  if (s) drafts[key] = s
  return { version: 1, drafts }
}

// ---- runtime -----------------------------------------------------------------------------------

/** Drafts of this session of the app (images with their bytes and thumbnails). */
const memory = new Map<string, Draft<DraftImage>>()
let store: DraftStore | null = null
let loading: Promise<DraftStore> | null = null
let timer = 0

export function loadDrafts(ctx: PluginContext): Promise<DraftStore> {
  if (store) return Promise.resolve(store)
  return (loading ??= (async () => {
    try {
      store = parseDrafts(await ctx.storage.get(DRAFTS_KEY, 'global'))
    } catch {
      store = EMPTY_DRAFTS
    }
    return store
  })())
}

/** The draft of `key` known now: this session's (with images), else the stored one once loaded. */
export function peekDraft<I extends DraftImage>(key: string): Draft<I> | null {
  return (memory.get(key) as Draft<I> | undefined) ?? (store?.drafts[key] as Draft<I> | undefined) ?? null
}

function persist(ctx: PluginContext) {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    if (store) void ctx.storage.set(DRAFTS_KEY, store as unknown as JsonValue, 'global').catch(() => undefined)
  }, 500)
}

/** Remember what the composer of `key` holds now (an empty draft removes it). */
export function saveDraft<I extends DraftImage>(ctx: PluginContext, key: string, d: Draft<I>): void {
  if (isEmptyDraft(d)) memory.delete(key)
  else memory.set(key, d)
  void loadDrafts(ctx).then((st) => {
    const next = rememberDraft(st, key, isEmptyDraft(d) ? null : d)
    if (JSON.stringify(next) === JSON.stringify(st)) return
    store = next
    persist(ctx)
  })
}

/** Forget the draft of `key` (sent). */
export function clearDraft(ctx: PluginContext, key: string): void {
  saveDraft(ctx, key, { text: '', caret: 0, files: [], images: [], at: Date.now() })
}

/** Is this image held by a remembered draft (its thumbnail must outlive the composer)? */
export const draftHolds = (key: string, imageId: string): boolean => !!memory.get(key)?.images.some((i) => i.id === imageId)
