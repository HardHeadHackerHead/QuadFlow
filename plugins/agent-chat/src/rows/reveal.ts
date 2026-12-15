/**
 * The item find-in-thread is on: collapsed rows that hold it (work groups, tool rows, thinking)
 * open so its text is on screen to highlight.
 */
import { createContext, useContext } from 'react'

export const RevealContext = createContext<string | null>(null)

/** True when the revealed item is one of `ids`. */
export function useRevealed(ids: readonly string[] | string): boolean {
  const r = useContext(RevealContext)
  if (!r) return false
  return typeof ids === 'string' ? ids === r : ids.includes(r)
}
