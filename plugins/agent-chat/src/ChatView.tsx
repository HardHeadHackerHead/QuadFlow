/**
 * The Agent Chat terminal view: the agent session running in the terminal, as a chat.
 * Read-only: the terminal stays where you talk to the agent.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { terminalViewContext, type PluginContext, type TileProps } from '@quadflow/plugin-api'
import { ChatList } from './rows/ChatList'
import { SubagentThreadsContext, type SubagentThreads } from './rows/Thread'
import { Composer } from './interaction/Composer'
import { StatusBar } from './interaction/StatusBar'
import { SessionFollower, type FollowState } from './session'
import { chatProvider } from './providers'
import { SessionHeader } from './header/SessionHeader'
import { ChatSettingsContext, useChatLook } from './settings/useChatLook'

export default function ChatView({ ctx, instance }: TileProps) {
  const term = terminalViewContext(instance)
  const agent = term?.agent ?? null
  if (!term) return <Empty>Open Agent Chat from a terminal tile's toolbar.</Empty>
  if (!agent) return <Empty>This terminal is not running an agent.</Empty>
  if (!chatProvider(agent.providerId)) return <Empty>Agent Chat does not read {agent.providerId} sessions yet.</Empty>
  if (!agent.sessionId) return <Empty>Waiting for the agent's session…</Empty>
  return <Chat key={agent.sessionId} ctx={ctx} terminalId={term.id} providerId={agent.providerId} sessionId={agent.sessionId} cwd={term.cwd} />
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="qf-ac qf-ac--empty" data-testid="agent-chat-empty">
      <p>{children}</p>
    </div>
  )
}

function Chat(p: { ctx: PluginContext; terminalId: string; providerId: string; sessionId: string; cwd: string }) {
  const { ctx, terminalId, providerId, sessionId, cwd } = p
  const look = useChatLook(ctx)
  const [state, setState] = useState<FollowState | null>(null)
  const follower = useRef<SessionFollower | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const keepFromBottom = useRef<number | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)

  useEffect(() => {
    const f = new SessionFollower(ctx, { providerId, sessionId, cwd }, (s) => setState({ ...s }))
    follower.current = f
    return () => f.stop()
  }, [ctx, providerId, sessionId, cwd])

  // Follow the bottom while it is in view; keep the position when older history is prepended.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (keepFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - keepFromBottom.current
      keepFromBottom.current = null
    } else if (stick.current) el.scrollTop = el.scrollHeight
  }, [state?.transcript.rev, state?.transcript.items.length])

  const onScroll = useCallback(() => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }, [])

  const loadEarlier = async () => {
    const el = scroller.current
    if (!follower.current || !el) return
    setLoadingEarlier(true)
    keepFromBottom.current = el.scrollHeight - el.scrollTop
    try {
      await follower.current.loadEarlier()
    } finally {
      setLoadingEarlier(false)
    }
  }

  // A new lookup whenever a subagent thread changes (cards re-render on its identity).
  const threadMap = state?.threads
  const threadsRev = state?.threadsRev ?? 0
  const threads = useMemo<SubagentThreads>(() => (id) => threadMap?.get(id) ?? null, [threadMap, threadsRev])

  const status = state?.status ?? { kind: 'resolving' }
  const items = state?.transcript.items ?? []
  return (
    <div className="qf-ac" data-testid="agent-chat" style={look.style} {...look.attrs}>
      <ChatSettingsContext.Provider value={look.settings}>
      <SessionHeader meta={state?.transcript.meta} />
      <div className="qf-ac__scroll" ref={scroller} onScroll={onScroll}>
        {state?.hasEarlier && (
          <button className="qf-ac__earlier" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
            {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {status.kind === 'resolving' && <p className="qf-ac__status">Opening the session…</p>}
        {status.kind === 'waiting' && <p className="qf-ac__status">Waiting for the agent to start the session…</p>}
        {status.kind === 'error' && <p className="qf-ac__status qf-ac__status--error">{status.message}</p>}
        {status.kind === 'live' && items.length === 0 && <p className="qf-ac__status">No messages yet. Talk to the agent in the terminal.</p>}
        <SubagentThreadsContext.Provider value={threads}>
          <ChatList items={items} cwd={cwd} />
        </SubagentThreadsContext.Provider>
      </div>
      {state && <StatusBar ctx={ctx} terminalId={terminalId} transcript={state.transcript} />}
      <Composer ctx={ctx} terminalId={terminalId} cwd={cwd} transcript={state?.transcript} />
      </ChatSettingsContext.Provider>
    </div>
  )
}
