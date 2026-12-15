/**
 * A plugin terminal view (API 1.5 `contributes.terminalViews`) inside a terminal
 * tile: the view's tile rendered by `TileHost`, with the terminal in
 * `instance.state.terminal` and the plugin's own state under the other keys.
 */
import { useCallback, useMemo } from 'react'
import type { JsonValue } from '@quadflow/plugin-api'
import TileHost from '../../plugins/TileHost'
import { terminalViewOf, updateTerminalView, type TerminalViewEntry } from '../../plugins/terminalViews'
import { useTerminalStore } from '../../stores/terminalStore'
import type { TerminalState } from '../../types'

interface Props {
  terminal: TerminalState
  entry: TerminalViewEntry
  visible: boolean
}

export default function TerminalPluginView({ terminal, entry, visible }: Props) {
  const { key, pluginId, view } = entry
  const own = terminal.view?.states?.[key]
  const agent = terminal.agent ?? null
  const title = terminal.title || terminal.originalPrompt || 'Terminal'
  // Restored, not resumed yet (the host's Resume card shows on the terminal itself).
  const resumePending = !!agent && !terminal.hasAutoResumed

  const instance = useMemo(() => {
    const base = own && typeof own === 'object' && !Array.isArray(own) ? own : {}
    const state = {
      ...base,
      terminal: { id: terminal.id, cwd: terminal.workingDirectory, title, agent: agent as unknown as JsonValue, resumePending },
    } as JsonValue
    return { id: `tview:${terminal.id}:${key}`, title: view.title, state }
  }, [own, terminal.id, terminal.workingDirectory, title, agent, resumePending, key, view.title])

  const config = useMemo(() => ({ id: `tview:${key}`, name: view.title, settings: {} as JsonValue }), [key, view.title])

  const onSetState = useCallback(
    (s: JsonValue) => {
      // `terminal` is host-owned: drop it from what the plugin stores.
      let next = s
      if (s && typeof s === 'object' && !Array.isArray(s) && 'terminal' in s) {
        const { terminal: _t, ...rest } = s
        next = rest
      }
      const t = useTerminalStore.getState().terminals.get(terminal.id)
      updateTerminalView(terminal.id, { states: { ...terminalViewOf(t).states, [key]: next } })
    },
    [terminal.id, key],
  )
  const onSetAttention = useCallback(
    (a: boolean) => useTerminalStore.getState().setTerminalAttention(terminal.id, a),
    [terminal.id],
  )
  // `close()` from the view: back to the terminal alone.
  const onClose = useCallback(() => updateTerminalView(terminal.id, { view: null }), [terminal.id])

  return (
    <TileHost
      pluginId={pluginId}
      contributionId={view.tile}
      instance={instance}
      config={config}
      mode="pane"
      visible={visible}
      onSetState={onSetState}
      onSetAttention={onSetAttention}
      onClose={onClose}
    />
  )
}
