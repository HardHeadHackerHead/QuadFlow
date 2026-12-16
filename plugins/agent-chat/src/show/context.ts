/**
 * What an HTML card needs from the chat around it: the terminal whose composer "Tell the agent"
 * fills (null in the session browser), and what this chat's transcript says about each page's
 * answer (reads.ts).
 */
import { createContext, useContext } from 'react'
import type { AgentReads } from './reads.ts'

export interface ShowContextValue {
  terminalId: string | null
  reads: ReadonlyMap<string, AgentReads>
  /** The session the pages come from (kept with the user's feedback on a page). */
  agent?: { providerId: string | null; sessionId: string | null } | null
}
export const ShowContext = createContext<ShowContextValue>({ terminalId: null, reads: new Map(), agent: null })
export const useShowContext = () => useContext(ShowContext)
