/**
 * The agent providers Agent Chat can read, by provider id (`contributes.agentProvider.id` of the
 * provider's plugin). Keep `contributes.terminalViews[0].providers` in the manifest in sync.
 */
import { claudeProvider } from './claude.ts'
import { codexProvider } from './codex.ts'
import type { ChatProvider } from './types'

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
