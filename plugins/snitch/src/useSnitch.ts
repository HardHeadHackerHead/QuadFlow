/**
 * Shared state of the Snitch views: this plugin's agent context (group switches, skills, the
 * pinned source) for the active project, reloaded on project changes and after every change the
 * views make.
 */
import { useCallback, useEffect, useState } from 'react'
import type { PluginAgentContextState, PluginContext, ProjectInfo } from '@quadflow/plugin-api'
import { create } from 'zustand'
import { errorText } from './actions'

interface SnitchStore {
  state: PluginAgentContextState | null
  /** Project the state belongs to. */
  root: string | null
  error: string | null
  set(p: Partial<SnitchStore>): void
}

export const useSnitchStore = create<SnitchStore>((set) => ({
  state: null,
  root: null,
  error: null,
  set: (p) => set(p),
}))

export async function reloadState(ctx: PluginContext): Promise<void> {
  const root = ctx.project.current()?.root ?? null
  if (!root) {
    useSnitchStore.getState().set({ state: null, root: null, error: null })
    return
  }
  try {
    const state = await ctx.agentContext.state({ projectRoot: root })
    if (ctx.project.current()?.root === root) useSnitchStore.getState().set({ state, root, error: null })
  } catch (e) {
    useSnitchStore.getState().set({ error: errorText(e), root })
  }
}

/** The active project, kept current. */
export function useProject(ctx: PluginContext): ProjectInfo | null {
  const [p, setP] = useState(() => ctx.project.current())
  useEffect(() => {
    return ctx.project.onDidChange((next) => setP(next))
  }, [ctx])
  return p
}

/** The agent context state of the active project (loaded on mount and on project change). */
export function useSnitchState(ctx: PluginContext) {
  const project = useProject(ctx)
  const state = useSnitchStore((s) => (s.root === project?.root ? s.state : null))
  const error = useSnitchStore((s) => s.error)
  const reload = useCallback(() => reloadState(ctx), [ctx])
  useEffect(() => {
    void reload()
  }, [reload, project?.root])
  return { project, state, error, reload }
}
