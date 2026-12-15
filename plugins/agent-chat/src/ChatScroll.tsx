/**
 * The scrolling transcript of one session (used by the terminal view and the session browser):
 * "load earlier", status lines, the virtualized rows (`rows/ChatList.tsx`), a "Jump to latest"
 * button with the number of new items while scrolled up, and an optimistic bubble for a message
 * just sent from the composer.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { ChatList, scrollToBottom } from './rows/ChatList'
import { Images } from './rows/Images'
import { SubagentThreadsContext, type SubagentThreads } from './rows/Thread'
import { PathContext, usePathEnv } from './paths/context'
import { useFollower } from './useFollower'
import { AgentRunsContext, useAgentRuns, useAgentRunsContext } from './subagents/context'
import type { FollowState, SessionFollower } from './session'

/** A message sent from the composer that the transcript does not show yet. */
export interface PendingMessage {
  text: string
  /** Object URLs of the attached images (revoked when it is dropped). */
  images: string[]
  /** User messages in the transcript when it was sent. */
  base: number
}

export const userCount = (items: readonly { kind: string }[] | undefined) =>
  items ? items.reduce((n, i) => n + (i.kind === 'user' || i.kind === 'command' ? 1 : 0), 0) : 0

export interface ChatScrollProps {
  ctx: PluginContext
  providerId: string
  sessionId: string
  cwd: string
  state: FollowState | null
  follower: SessionFollower | null
  /** Shown when the session has no messages. */
  emptyText: string
  pending?: PendingMessage | null
  /** The home folder when already known (session browser). */
  home?: string | null
  children?: ReactNode
}

export function ChatScroll(p: ChatScrollProps) {
  const { ctx, state, follower, cwd } = p
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  /** Last item seen when the user scrolled away from the bottom. */
  const seenId = useRef<string | null>(null)
  const items = state?.transcript.items ?? []
  const paths = usePathEnv(ctx, cwd, { providerId: p.providerId, sessionId: state?.sessionId ?? p.sessionId }, p.home)

  const onStickChange = (b: boolean) => {
    if (!b) seenId.current = items.length ? items[items.length - 1].id : null
    setAtBottom(b)
  }

  const loadEarlier = async () => {
    if (!follower) return
    setLoadingEarlier(true)
    try {
      await follower.loadEarlier()
    } finally {
      setLoadingEarlier(false)
    }
  }

  // A new lookup whenever a subagent thread changes (cards re-render on its identity).
  const threadMap = state?.threads
  const threadsRev = state?.threadsRev ?? 0
  const threads = useMemo<SubagentThreads>(() => (id) => threadMap?.get(id) ?? null, [threadMap, threadsRev])
  // The subagent runs: the chat's (terminal view), else this transcript's own (session browser).
  const outerRuns = useAgentRunsContext()
  const ownRuns = useAgentRuns(outerRuns ? null : state?.transcript, outerRuns ? null : threadMap, threadsRev)

  let newCount = 0
  if (!atBottom) {
    let i = items.length - 1
    while (i >= 0 && items[i].id !== seenId.current) i--
    newCount = items.length - 1 - i
    if (i < 0 && seenId.current !== null) newCount = 0 // not found (session switched): no count
  }

  const status = state?.status ?? { kind: 'resolving' }
  const pending = p.pending && (p.pending.text || p.pending.images.length > 0) ? p.pending : null
  // Show the optimistic bubble at the bottom.
  useEffect(() => {
    if (pending) scrollToBottom(scroller.current, stick)
  }, [pending])

  return (
    <div className="qf-ac__scrollwrap">
      <div className="qf-ac__scroll" ref={scroller} data-testid="agent-chat-scroll">
        {state?.hasEarlier && (
          <button className="qf-ac__earlier" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
            {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {status.kind === 'resolving' && <p className="qf-ac__status">Opening the session…</p>}
        {status.kind === 'waiting' && <p className="qf-ac__status">Waiting for the agent to start the session…</p>}
        {status.kind === 'error' && <p className="qf-ac__status qf-ac__status--error">{status.message}</p>}
        {status.kind === 'live' && items.length === 0 && !pending && <p className="qf-ac__status">{p.emptyText}</p>}
        <PathContext.Provider value={paths}>
          <SubagentThreadsContext.Provider value={threads}>
            <AgentRunsContext.Provider value={outerRuns ?? ownRuns}>
              <ChatList items={items} cwd={cwd} scroller={scroller} stick={stick} onStickChange={onStickChange} />
            </AgentRunsContext.Provider>
          </SubagentThreadsContext.Provider>
        </PathContext.Provider>
        {pending && (
          <div className="qf-ac__row qf-ac__row--user qf-ac__row--pending" data-kind="pending" title="Sending…">
            <div className="qf-ac__bubble">
              {pending.text && <div className="qf-ac__usertext">{pending.text}</div>}
              {pending.images.length > 0 && <Images urls={pending.images} pending />}
            </div>
          </div>
        )}
        {p.children}
      </div>
      {!atBottom && (
        <button
          className="qf-ac__jump"
          onClick={() => {
            scrollToBottom(scroller.current, stick)
            setAtBottom(true)
          }}
          title="Jump to latest"
          data-testid="agent-chat-jump"
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Jump to latest
          {newCount > 0 && <span className="qf-ac__jumpcount">{newCount > 99 ? '99+' : newCount}</span>}
        </button>
      )}
    </div>
  )
}

/** A whole session, read-only (the session browser). */
export function SessionTranscript(p: { ctx: PluginContext; providerId: string; sessionId: string; cwd: string; home: string | null }) {
  const { state, follower } = useFollower(p.ctx, p.providerId, p.sessionId, p.cwd)
  return <ChatScroll ctx={p.ctx} providerId={p.providerId} sessionId={p.sessionId} cwd={p.cwd} state={state} follower={follower} home={p.home} emptyText="This session has no messages." />
}
