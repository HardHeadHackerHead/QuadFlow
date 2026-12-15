/**
 * React glue for subagents: the derived runs of the session (`model.ts`), the drill-in navigation
 * (which agent's transcript replaces the timeline) and a ticking clock for live elapsed times.
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { Transcript } from '../transcript'
import type { SubagentThreadData } from '../providers/types'
import { deriveRuns, type AgentRuns } from './model'

/** The session's runs; null outside a chat (then rows fall back to their own data). */
export const AgentRunsContext = createContext<AgentRuns | null>(null)

export interface AgentNav {
  /** Open agent views, outermost first (parent tool call ids). Empty: the main timeline. */
  stack: string[]
  /** Open the agent of tool call `key` (with its parents in the breadcrumb). */
  open(key: string): void
  /** Show `stack[0..depth)`; 0 = back to the main session. */
  to(depth: number): void
}

/** Drill-in navigation; null where agents cannot be opened (rows expand inline instead). */
export const AgentNavContext = createContext<AgentNav | null>(null)

export const useAgentRunsContext = () => useContext(AgentRunsContext)
export const useAgentNav = () => useContext(AgentNavContext)

/**
 * The runs of `transcript` + `threads`, recomputed when either changes. The transcript is mutated
 * in place, so its `rev` (and the meta object) is the change signal.
 */
export function useAgentRuns(transcript: Transcript | null | undefined, threads: ReadonlyMap<string, SubagentThreadData> | null | undefined, threadsRev?: number): AgentRuns {
  const rev = transcript?.rev ?? -1
  const len = transcript?.items.length ?? 0
  const meta = transcript?.meta
  return useMemo(() => deriveRuns(transcript?.items ?? [], threads, meta), [transcript, rev, len, meta, threads, threadsRev])
}

/** `Date.now()`, re-rendering every `ms` while `active`. */
export function useNow(active: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [active, ms])
  return now
}
