/**
 * Above the composer: what the agent is doing now (working / waiting for you) and Stop.
 * Interaction area.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../parse'

export interface StatusBarProps {
  ctx: PluginContext
  terminalId: string
  transcript: Transcript
}

export function StatusBar(_: StatusBarProps) {
  return null
}
