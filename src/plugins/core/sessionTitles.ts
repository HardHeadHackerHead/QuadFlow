/**
 * Titles QuadFlow gave agent sessions, kept after their terminal closes (History tile).
 *
 * A terminal's title is generated (`auto`) or set by the user (`manual`); it lives only as long
 * as the terminal. The core plugin records it per session (`<providerId>:<sessionId>`) in its own
 * plugin storage (one value, capped, oldest dropped) so History can name sessions that are no
 * longer open. A manual title (a terminal rename, or a rename in History) is never replaced by a
 * generated one.
 */
import { create } from 'zustand'
import type { PluginContext } from '@quadflow/plugin-api'
import { useTerminalStore } from '../../stores/terminalStore'

export interface SavedTitle {
  /** The title. */
  t: string
  /** `manual`: set by the user; `auto`: generated. */
  s: 'manual' | 'auto'
  /** When it was saved (ms). */
  at: number
}

const STORAGE_KEY = 'session-titles'
/** Most titles kept (about 600 KB; plugin storage allows 1 MiB per value). */
const MAX_TITLES = 5000
const SAVE_DELAY_MS = 1500

export const sessionKey = (providerId: string, sessionId: string) => `${providerId}:${sessionId}`

export const useSavedTitles = create<{ titles: Record<string, SavedTitle>; loaded: boolean }>(() => ({ titles: {}, loaded: false }))

let ctxRef: PluginContext | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribe: (() => void) | null = null

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    const ctx = ctxRef
    if (!ctx) return
    let titles = useSavedTitles.getState().titles
    const keys = Object.keys(titles)
    if (keys.length > MAX_TITLES) {
      const keep = keys.sort((a, b) => titles[b].at - titles[a].at).slice(0, MAX_TITLES)
      titles = Object.fromEntries(keep.map((k) => [k, titles[k]]))
      useSavedTitles.setState({ titles })
    }
    void ctx.storage.set(STORAGE_KEY, titles as unknown as Record<string, never>).catch((e) => ctx.log.warn('saving session titles failed:', e))
  }, SAVE_DELAY_MS)
}

/** Save `title` for a session unless a manual title would be replaced by a generated one. */
export function saveTitle(key: string, title: string, source: 'manual' | 'auto'): void {
  const t = title.trim()
  if (!t) return
  const prev = useSavedTitles.getState().titles[key]
  if (prev && (prev.t === t && prev.s === source)) return
  if (prev?.s === 'manual' && source === 'auto') return
  useSavedTitles.setState((s) => ({ titles: { ...s.titles, [key]: { t, s: source, at: Date.now() } } }))
  scheduleSave()
}

/** Forget a saved title (History "reset name"). */
export function clearTitle(key: string): void {
  if (!useSavedTitles.getState().titles[key]) return
  useSavedTitles.setState((s) => {
    const next = { ...s.titles }
    delete next[key]
    return { titles: next }
  })
  scheduleSave()
}

/** Record the title of every agent terminal that has a real (not default) one. */
function recordTerminals() {
  useTerminalStore.getState().terminals.forEach((term) => {
    const a = term.agent
    if (!a?.sessionId || !term.title) return
    if (term.titleSource !== 'auto' && term.titleSource !== 'manual') return
    saveTitle(sessionKey(a.providerId, a.sessionId), term.title, term.titleSource)
  })
}

/** Load saved titles and start recording terminal titles (once; the core plugin's activate). */
export async function startSessionTitles(ctx: PluginContext): Promise<void> {
  if (ctxRef) return
  ctxRef = ctx
  try {
    const stored = await ctx.storage.get<Record<string, SavedTitle>>(STORAGE_KEY)
    const valid: Record<string, SavedTitle> = {}
    for (const [k, v] of Object.entries(stored ?? {})) {
      if (v && typeof v.t === 'string' && (v.s === 'manual' || v.s === 'auto') && typeof v.at === 'number') valid[k] = v
    }
    // Titles recorded before the load finished win over the stored ones.
    useSavedTitles.setState((s) => ({ titles: { ...valid, ...s.titles }, loaded: true }))
  } catch (e) {
    ctx.log.warn('loading session titles failed:', e)
    useSavedTitles.setState({ loaded: true })
  }
  recordTerminals()
  unsubscribe = useTerminalStore.subscribe((state, prev) => {
    if (state.terminals !== prev.terminals) recordTerminals()
  })
}

export function stopSessionTitles(): void {
  unsubscribe?.()
  unsubscribe = null
  if (saveTimer) {
    // Flush the pending save rather than losing it.
    clearTimeout(saveTimer)
    saveTimer = null
    void ctxRef?.storage.set(STORAGE_KEY, useSavedTitles.getState().titles as unknown as Record<string, never>).catch(() => undefined)
  }
  ctxRef = null
}
