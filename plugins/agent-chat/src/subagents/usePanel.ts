/**
 * The terminal side of the subagent controls: a `PanelIO` over the chat's shared terminal watcher
 * (`interaction/terminal.ts`) for the key-driven agent panel (`cliPanel.ts`), and the actions the
 * strip and the agent view offer — each serialized per terminal so two never interleave keys.
 */
import { useMemo } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { useTerminalWatch } from '../interaction/terminal'
import { backgroundTask, openAgent, openMain, serialize, stopAgent, stopAllAgents, viewingNow, type PanelIO, type PanelResult, type PanelTarget } from './cliPanel'
import type { AgentRun, AgentRuns } from './model'

/** Raw output read for one screen check. */
const SCREEN_BYTES = 96 * 1024

export interface PanelActions {
  /** Keys can be sent and the screen read (`terminal:io`, a live terminal). */
  ready: boolean
  exited: boolean
  open(target: PanelTarget): Promise<PanelResult>
  main(): Promise<PanelResult>
  stop(target: PanelTarget): Promise<PanelResult>
  stopAll(): Promise<void>
  background(): Promise<void>
  /** The agent the CLI shows now (`Message @name…`), when its prompt is empty. */
  viewing(): Promise<string | null>
  /** Type a message and submit it (in whatever view the CLI is in). */
  send(chunks: readonly string[]): Promise<void>
}

export function usePanel(ctx: PluginContext, terminalId: string): PanelActions {
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const ready = !!watch && state.hasSignal && !state.exited
  return useMemo<PanelActions>(() => {
    const io: PanelIO = {
      write: (d) => (watch ? watch.write(d) : Promise.reject(new Error('The terminal is not available.'))),
      screen: () => ctx.terminals.readBuffer(terminalId, SCREEN_BYTES),
      settle: () => (watch ? watch.settle(140, 140, 1200) : new Promise((r) => setTimeout(r, 300))),
    }
    const run = <T,>(f: () => Promise<T>) => serialize(terminalId, f)
    return {
      ready,
      exited: state.exited,
      open: (t) => run(() => openAgent(io, t)),
      main: () => run(() => openMain(io)),
      stop: (t) => run(() => stopAgent(io, t)),
      stopAll: () => run(() => stopAllAgents(io)),
      background: () => run(() => backgroundTask(io)),
      viewing: () => run(() => viewingNow(io)),
      send: (chunks) => run(async () => (watch ? watch.send(chunks).then(() => {}) : Promise.reject(new Error('The terminal is not available.')))),
    }
  }, [ctx, terminalId, watch, ready, state.exited])
}

/** How the CLI's agent panel names `run`, with its rank among same-type running agents. */
export function panelTarget(run: AgentRun, runs: AgentRuns | null): PanelTarget {
  const t: PanelTarget = { agentType: run.agentType, description: run.description }
  if (run.name) t.name = run.name
  if (runs) {
    const same = runs.order.map((k) => runs.byKey.get(k)!).filter((r) => r && r.status === 'running' && r.agentType === run.agentType)
    const i = same.findIndex((r) => r.key === run.key)
    if (i > 0) t.ordinal = i
  }
  return t
}
