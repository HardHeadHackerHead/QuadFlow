/**
 * Pinned pages: pages the user (or the agent, `quadflow show page.html --pin`) keeps handy. Per
 * project, in `renders/pins.json` of the plugin's `projectPluginLocal` scope (machine state next to
 * the renders, so the CLI and every chat of the project share it). Pure (test/show-live.test.ts).
 */
import { RENDERS_DIR } from './detect.ts'

export const PINS_FILE = `${RENDERS_DIR}/pins.json`
/** Most pins kept (the oldest go first). */
export const MAX_PINS = 50

export interface Pin {
  id: string
  title: string
  /** When it was pinned (ISO). */
  at: string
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
      out.push({ id: p.id, title: typeof p.title === 'string' ? p.title : p.id, at: typeof p.at === 'string' ? p.at : '' })
    }
    return out
  } catch {
    return []
  }
}

export const pinsText = (pins: readonly Pin[]): string => JSON.stringify({ version: 1, pins }, null, 2) + '\n'

/** Pins with `id` pinned (on) or not; a new pin goes first. */
export function setPinned(pins: readonly Pin[], id: string, on: boolean, title = id, now: Date = new Date()): Pin[] {
  const rest = pins.filter((p) => p.id !== id)
  if (!on) return rest
  const prev = pins.find((p) => p.id === id)
  return [{ id, title: title || prev?.title || id, at: prev?.at || now.toISOString() }, ...rest].slice(0, MAX_PINS)
}

export const isPinned = (pins: readonly Pin[], id: string): boolean => pins.some((p) => p.id === id)

/** `items` with the pinned ones first (in pin order), the rest in their order. */
export function pinnedFirst<T extends { id: string }>(items: readonly T[], pins: readonly Pin[]): T[] {
  const rank = new Map(pins.map((p, i) => [p.id, i]))
  const pinned = items.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  return [...pinned, ...items.filter((x) => !rank.has(x.id))]
}
