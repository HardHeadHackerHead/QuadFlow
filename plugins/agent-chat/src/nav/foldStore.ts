/**
 * Which turn folds are open. Module state (rows are virtualized and remount; the choice must
 * survive that), keyed by the turn's prompt id. A turn you never toggled follows the global mode:
 * `auto` opens only a turn that is still running.
 */
import { useSyncExternalStore } from 'react'
import type { Turn } from './turns.ts'

export type FoldMode = 'auto' | 'open' | 'closed'

const overrides = new Map<string, boolean>()
let mode: FoldMode = 'auto'
let version = 0
const listeners = new Set<() => void>()

const bump = () => {
  version++
  for (const l of listeners) l()
}

export function isTurnOpen(t: Turn): boolean {
  const o = overrides.get(t.id)
  if (o !== undefined) return o
  if (mode === 'open') return true
  if (mode === 'closed') return false
  return t.state === 'running' || t.state === 'stalled'
}

export function setTurnOpen(id: string, open: boolean) {
  if (overrides.get(id) === open) return
  overrides.set(id, open)
  bump()
}

export function setFoldMode(m: FoldMode) {
  mode = m
  overrides.clear()
  bump()
}

export const foldMode = () => mode

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Re-render when any fold opens or closes. */
export function useFoldVersion(): number {
  return useSyncExternalStore(subscribe, () => version)
}
