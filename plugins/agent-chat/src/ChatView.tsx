/**
 * The Agent Chat tile. As a terminal view: the agent session running in the terminal, as a chat,
 * with a composer that types into the terminal. Opened on its own (Tools menu): the session
 * browser — recent sessions of the project, read-only, resumable in a terminal.
 */
import { useCallback, useEffect, useState } from 'react'
import { terminalViewContext, type PluginContext, type TileProps } from '@quadflow/plugin-api'
import { ChatScroll, userCount, type PendingMessage } from './ChatScroll'
import { SessionBrowser } from './browser/SessionBrowser'
import { Composer } from './interaction/Composer'
import { StatusBar } from './interaction/StatusBar'
import { QueuedBar } from './interaction/QueuedBar'
import { chatProvider } from './providers'
import { useFollower } from './useFollower'
import { SessionHeader } from './header/SessionHeader'
import { ChatSettingsContext, useChatLook } from './settings/useChatLook'
import { ChatLookRoot } from './settings/ChatLookRoot'

export default function ChatView(props: TileProps) {
  const { ctx, instance } = props
  const term = terminalViewContext(instance)
  const agent = term?.agent ?? null
  if (!term)
    return (
      <ChatLookRoot ctx={ctx}>
        <SessionBrowser {...props} />
      </ChatLookRoot>
    )
  if (!agent) return <Empty>This terminal is not running an agent.</Empty>
  if (!chatProvider(agent.providerId)) return <Empty>Agent Chat does not read {agent.providerId} sessions yet.</Empty>
  if (!agent.sessionId) return <Empty>Waiting for the agent's session…</Empty>
  return <Chat key={agent.sessionId} ctx={ctx} terminalId={term.id} providerId={agent.providerId} sessionId={agent.sessionId} cwd={term.cwd} />
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="qf-ac qf-ac--empty" data-testid="agent-chat-empty">
      <p>{children}</p>
    </div>
  )
}

/** Drop an optimistic message the transcript never confirmed after this long. */
const PENDING_MS = 20_000

function Chat(p: { ctx: PluginContext; terminalId: string; providerId: string; sessionId: string; cwd: string }) {
  const { ctx, terminalId, providerId, sessionId, cwd } = p
  const { state, follower } = useFollower(ctx, providerId, sessionId, cwd)
  const look = useChatLook(ctx)
  const [pending, setPending] = useState<PendingMessage | null>(null)

  const dropPending = useCallback(() => {
    setPending((cur) => {
      cur?.images.forEach((u) => URL.revokeObjectURL(u))
      return null
    })
  }, [])
  const onSent = useCallback((m: PendingMessage) => {
    setPending((cur) => {
      cur?.images.forEach((u) => URL.revokeObjectURL(u))
      return m.images.length ? m : null
    })
  }, [])
  // The transcript has the message: the real row shows its images.
  const users = userCount(state?.transcript.items)
  useEffect(() => {
    if (pending && users > pending.base) dropPending()
  }, [pending, users, dropPending])
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(dropPending, PENDING_MS)
    return () => clearTimeout(t)
  }, [pending, dropPending])
  useEffect(() => dropPending, [dropPending])

  return (
    <div className="qf-ac" data-testid="agent-chat" style={look.style} {...look.attrs}>
      <ChatSettingsContext.Provider value={look.settings}>
      <SessionHeader meta={state?.transcript.meta} />
      <ChatScroll
        ctx={ctx}
        providerId={providerId}
        sessionId={sessionId}
        cwd={cwd}
        state={state}
        follower={follower}
        pending={pending}
        emptyText="No messages yet. Talk to the agent in the terminal."
      />
      {state && <QueuedBar transcript={state.transcript} />}
      {state && <StatusBar ctx={ctx} terminalId={terminalId} transcript={state.transcript} />}
      <Composer ctx={ctx} terminalId={terminalId} cwd={cwd} transcript={state?.transcript} onSent={onSent} />
      </ChatSettingsContext.Provider>
    </div>
  )
}
