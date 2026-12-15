/**
 * The agent providers Agent Chat can read, by provider id (`contributes.agentProvider.id` of the
 * provider's plugin). Keep `contributes.terminalViews[0].providers` in the manifest in sync.
 */
import { applyClaudeLine } from './claude.ts'
import { watchClaudeProcess } from './claudeProcess.ts'
import { claudeSubagents } from './claudeSubagents.ts'
import { codexProvider } from './codex.ts'
import type { ChatProvider } from './types'

export type { SubagentSource, SubagentThreadData } from './types'

const claudeProvider: ChatProvider = {
  id: 'claude-code',
  parseLine: applyClaudeLine,
  watchSessionSwitches: watchClaudeProcess,
  subagents: claudeSubagents,
}

export type { ChatProvider, SessionRef, SessionSwitchWatcher } from './types'

const PROVIDERS: Record<string, ChatProvider> = {
  [claudeProvider.id]: claudeProvider,
  [codexProvider.id]: codexProvider,
}

/** The provider for `providerId`, `null` when Agent Chat cannot read its sessions. */
export function chatProvider(providerId: string): ChatProvider | null {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, providerId) ? PROVIDERS[providerId] : null
}

/** Provider ids Agent Chat supports. */
export const SUPPORTED_PROVIDERS: readonly string[] = Object.keys(PROVIDERS)
