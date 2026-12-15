/**
 * Type to the agent from the chat: the text goes to the terminal as if typed there.
 * Interaction area.
 */
import type { PluginContext } from '@quadflow/plugin-api'

export interface ComposerProps {
  ctx: PluginContext
  terminalId: string
  cwd: string
}

export function Composer(_: ComposerProps) {
  return null
}
