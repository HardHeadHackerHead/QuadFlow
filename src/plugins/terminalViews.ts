/**
 * Terminal views (plugin API 1.5, `contributes.terminalViews`): plugin views a
 * terminal tile can switch to, or show beside the terminal (e.g. a chat view of
 * the agent session running in it). A view renders one of its plugin's tiles;
 * the host passes the terminal in the tile's `instance.state.terminal`.
 *
 * The selection lives on the terminal (`TerminalState.view`) and is saved with
 * the workspace.
 */
import { useMemo } from 'react'
import type { TerminalViewSpec } from '../generated/bindings'
import { useTerminalStore } from '../stores/terminalStore'
import type { TerminalState, TerminalViewState } from '../types'
import { usePluginRegistry } from './registry'

export interface TerminalViewEntry {
  /** `<pluginId>/<viewId>` */
  key: string
  pluginId: string
  view: TerminalViewSpec
}

export const viewKey = (pluginId: string, viewId: string) => `${pluginId}/${viewId}`

/** Same rule as `TerminalViewSpec::applies_to` in Rust. */
export function viewAppliesTo(view: TerminalViewSpec, providerId: string | null | undefined): boolean {
  const list = view.providers
  if (list?.includes('*')) return true
  if (!providerId) return false
  return !list || list.includes(providerId)
}

/** The views of active plugins that apply to a terminal running `providerId` (null = plain shell). */
export function useTerminalViews(providerId: string | null | undefined): TerminalViewEntry[] {
  const views = usePluginRegistry((s) => s.contributions?.terminalViews)
  return useMemo(
    () =>
      (views ?? [])
        .filter((c) => viewAppliesTo(c.contribution, providerId))
        .map((c) => ({ key: viewKey(c.pluginId, c.contribution.id), pluginId: c.pluginId, view: c.contribution })),
    [views, providerId],
  )
}

/** Look up a view contribution by key (any terminal). */
export function findTerminalView(key: string): TerminalViewEntry | null {
  const c = usePluginRegistry.getState().contributions?.terminalViews.find((v) => viewKey(v.pluginId, v.contribution.id) === key)
  return c ? { key, pluginId: c.pluginId, view: c.contribution } : null
}

const DEFAULT_VIEW: TerminalViewState = { view: null, layout: 'replace' }

export function terminalViewOf(t: TerminalState | undefined): TerminalViewState {
  return t?.view ?? DEFAULT_VIEW
}

/** Merge `patch` into the terminal's view state (saved with the workspace). */
export function updateTerminalView(terminalId: string, patch: Partial<TerminalViewState>): void {
  const store = useTerminalStore.getState()
  const t = store.terminals.get(terminalId)
  if (!t) return
  store.updateTerminal(terminalId, { view: { ...terminalViewOf(t), ...patch } })
}

export type TerminalViewLayout = 'terminal' | 'replace' | 'split'

/**
 * Show `key` in the terminal's tile (`layout` `replace` or `split`), or the
 * terminal alone (`key` null or layout `terminal`). Throws when the view does
 * not exist or does not apply to the terminal.
 */
export function showTerminalView(terminalId: string, key: string | null, layout?: TerminalViewLayout): void {
  const t = useTerminalStore.getState().terminals.get(terminalId)
  if (!t) throw new Error(`terminal ${terminalId} not found`)
  if (key === null || layout === 'terminal') {
    updateTerminalView(terminalId, { view: null })
    return
  }
  const entry = findTerminalView(key)
  if (!entry) throw new Error(`terminal view ${key} not found (is its plugin enabled?)`)
  if (!viewAppliesTo(entry.view, t.agent?.providerId)) throw new Error(`terminal view ${key} does not apply to terminal ${terminalId}`)
  updateTerminalView(terminalId, { view: key, ...(layout ? { layout } : {}) })
}
