/** What the timeline's rows may do to the live session (terminal view only; null in the session browser). */
import { createContext, useContext } from 'react'
import type { ChatItem } from '../transcript'

export type UserItem = Extract<ChatItem, { kind: 'user' }>

export interface ChatActions {
  /** Rewind to before `item` (`rewind`), or rewind and put its text into the composer (`edit`). */
  rewind(item: UserItem, intent: 'rewind' | 'edit'): void
  /** Whether rewinding is possible at all (Claude Code, terminal followed). */
  canRewind: boolean
  /** Run a `! command` line in the agent's terminal (Claude Code's shell prefix); absent where unsupported. */
  run?: (line: string) => Promise<boolean>
  /** `run` can be used now (the agent is idle). */
  canRun?: boolean
}

/** A runnable `! command` line (Claude Code's shell prefix), or null. */
export function bangCommand(text: string): string | null {
  const t = text.trim()
  if (t.includes('\n')) return null
  return /^!\s*\S/.test(t) ? t : null
}

export const ChatActionsContext = createContext<ChatActions | null>(null)
export const useChatActions = () => useContext(ChatActionsContext)
