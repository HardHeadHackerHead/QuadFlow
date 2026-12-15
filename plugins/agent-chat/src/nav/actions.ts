/** What the timeline's rows may do to the live session (terminal view only; null in the session browser). */
import { createContext, useContext } from 'react'
import type { ChatItem } from '../transcript'

export type UserItem = Extract<ChatItem, { kind: 'user' }>

export interface ChatActions {
  /** Rewind to before `item` (`rewind`), or rewind and put its text into the composer (`edit`). */
  rewind(item: UserItem, intent: 'rewind' | 'edit'): void
  /** Whether rewinding is possible at all (Claude Code, terminal followed). */
  canRewind: boolean
}

export const ChatActionsContext = createContext<ChatActions | null>(null)
export const useChatActions = () => useContext(ChatActionsContext)
