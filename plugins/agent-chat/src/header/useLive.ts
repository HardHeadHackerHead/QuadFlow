/** The live session's state for the header and the timeline: working / needs input / idle. */
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../transcript'
import { useTerminalWatch, type TerminalWatch } from '../interaction/terminal'
import { useActivity } from '../dock/useActivity'
import { liveStatus, type LiveStatus } from './data'

export function useLive(ctx: PluginContext, terminalId: string, transcript: Transcript | undefined): { status: LiveStatus; working: boolean; watch: TerminalWatch | null; idleTyping: boolean } {
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const { activity } = useActivity(transcript, watch, state)
  const status = liveStatus({ hasSignal: state.hasSignal, exited: state.exited, working: activity.working, prompt: !!state.prompt, pending: activity.pending })
  return { status, working: activity.working, watch, idleTyping: state.hasSignal && !state.exited && !activity.working && !state.prompt }
}
