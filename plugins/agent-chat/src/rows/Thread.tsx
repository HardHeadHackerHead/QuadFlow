/**
 * Subagent threads: the transcript of a subagent (Agent / Task tool call), rendered nested under
 * its tool card. The data comes from whoever owns the session (`SubagentThreadsContext`): it maps
 * the parent `tool_use` id to the subagent's parsed items. Without a provider no thread is shown.
 */
import { createContext, memo, useState } from 'react'
import type { ChatItem } from '../parse'
import { ChatList } from './ChatList'

export interface SubagentThread {
  /** The subagent's transcript, parsed like the main one. */
  items: ChatItem[]
  /** `subagent_type` / meta `agentType`, when known. */
  agentType?: string
  /** False once the subagent finished (meta `finished`). */
  running?: boolean
}

/** Parent `tool_use` id → the subagent thread, or null when none is known (yet). */
export type SubagentThreads = (toolUseId: string) => SubagentThread | null

/** Provide a new function identity whenever thread data changes so cards re-render. */
export const SubagentThreadsContext = createContext<SubagentThreads | null>(null)

/** Items shown before "Show earlier" in a long thread. */
const TAIL = 40

/** A subagent's transcript as a nested, indented chat. */
export const Thread = memo(function Thread({ thread, cwd }: { thread: SubagentThread; cwd: string }) {
  const [all, setAll] = useState(false)
  const { items } = thread
  const hidden = all ? 0 : Math.max(0, items.length - TAIL)
  return (
    <div className="qf-ac__thread" data-kind="thread">
      {hidden > 0 && (
        <button className="qf-ac__more" onClick={() => setAll(true)}>
          Show {hidden.toLocaleString()} earlier {hidden === 1 ? 'step' : 'steps'}
        </button>
      )}
      {items.length === 0 ? <p className="qf-ac__status">{thread.running === false ? 'No messages.' : 'Starting…'}</p> : <ChatList items={hidden ? items.slice(hidden) : items} cwd={cwd} />}
    </div>
  )
})
