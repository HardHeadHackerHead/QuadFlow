/** What the main timeline tells its rows about turns (Copy turn on a turn's final answer). */
import { createContext, useContext } from 'react'

export interface TimelineInfo {
  /** The whole turn as Markdown when `itemId` is the final answer of a turn; else null. */
  turnText(itemId: string): string | null
}

export const TimelineContext = createContext<TimelineInfo | null>(null)
export const useTimeline = () => useContext(TimelineContext)
