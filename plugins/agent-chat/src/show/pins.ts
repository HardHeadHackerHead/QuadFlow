/**
 * Pinned pages: pages the user (or the agent, `quadflow show page.html --pin`) keeps handy. Per
 * project, in `pins/<project>.json` of the plugin's app-wide `pluginData` scope (store.ts; 0.5 kept
 * them in `renders/pins.json` of `projectPluginLocal`, still read as a fallback), so the CLI and
 * every chat of the project share it. A pin shows in the chat that
 * showed the page (picture-in-picture, src/show/pip/), or in every chat of the project when
 * `allChats` is on. Pins made by an agent (`by: 'agent'`) unpin themselves once the user answers
 * the page (pip/model.ts `shouldAutoUnpin`); the user's own pins stay until unpinned. Pure
 * (test/show-live.test.ts, test/pip.test.ts).
 */
import { RENDERS_DIR } from './detect.ts'

/** The 0.5 pin file (`projectPluginLocal`); 0.6 keeps pins in `pluginData` (store.ts `pinsRelPath`). */
export const PINS_FILE = `${RENDERS_DIR}/pins.json`
/** Most pins kept (the oldest go first). */
export const MAX_PINS = 50

export interface Pin {
  id: string
  title: string
  /** When it was pinned (ISO). */
  at: string
  /** Pinned by an agent (the CLI): it unpins itself after the user answers the page. Absent: the user. */
  by?: 'agent'
  /** Shown in every chat of the project, not only in the one that showed it. */
  allChats?: boolean
}

export interface PinOptions {
  by?: 'user' | 'agent'
  allChats?: boolean
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function parsePins(text: string | null | undefined): Pin[] {
  if (!text) return []
  try {
    const v = JSON.parse(text) as unknown
    const list = isObj(v) && Array.isArray(v.pins) ? v.pins : []
    const seen = new Set<string>()
    const out: Pin[] = []
    for (const p of list) {
      if (!isObj(p) || typeof p.id !== 'string' || seen.has(p.id)) continue
      seen.add(p.id)
      const pin: Pin = { id: p.id, title: typeof p.title === 'string' ? p.title : p.id, at: typeof p.at === 'string' ? p.at : '' }
      if (p.by === 'agent') pin.by = 'agent'
      if (p.allChats === true) pin.allChats = true
      out.push(pin)
    }
    return out
  } catch {
    return []
  }
}

export const pinsText = (pins: readonly Pin[]): string => JSON.stringify({ version: 1, pins }, null, 2) + '\n'

/**
 * Pins with `id` pinned (on) or not; a new pin goes first. Pinning a page that is pinned already
 * keeps its place and time; `o.by` / `o.allChats` change who pinned it and where it shows (a user
 * pinning an agent's pin makes it the user's, so it no longer unpins itself).
 */
export function setPinned(pins: readonly Pin[], id: string, on: boolean, title = id, now: Date = new Date(), o: PinOptions = {}): Pin[] {
  const rest = pins.filter((p) => p.id !== id)
  if (!on) return rest
  const prev = pins.find((p) => p.id === id)
  const pin: Pin = { id, title: title || prev?.title || id, at: prev?.at || now.toISOString() }
  const by = o.by ?? (prev?.by === 'agent' ? 'agent' : 'user')
  if (by === 'agent') pin.by = 'agent'
  if (o.allChats ?? prev?.allChats) pin.allChats = true
  if (prev) return pins.map((p) => (p.id === id ? pin : p))
  return [pin, ...rest].slice(0, MAX_PINS)
}

export const isPinned = (pins: readonly Pin[], id: string): boolean => pins.some((p) => p.id === id)

/** `items` with the pinned ones first (in pin order), the rest in their order. */
export function pinnedFirst<T extends { id: string }>(items: readonly T[], pins: readonly Pin[]): T[] {
  const rank = new Map(pins.map((p, i) => [p.id, i]))
  const pinned = items.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  return [...pinned, ...items.filter((x) => !rank.has(x.id))]
}
