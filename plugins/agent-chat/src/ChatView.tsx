/**
 * The Agent Chat tile. As a terminal view: the agent session running in the terminal, as a chat,
 * with a composer that types into the terminal. Opened on its own (Tools menu): the session
 * browser — recent sessions of the project, read-only, resumable in a terminal.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { terminalViewContext, type PluginContext, type TileProps } from '@quadflow/plugin-api'
import { ChatScroll, userCount, type PendingMessage } from './ChatScroll'
import { SessionBrowser } from './browser/SessionBrowser'
import { ComposerArea } from './composer/ComposerArea'
import type { SentMessage } from './interaction/Composer'
import { chatProvider } from './providers'
import { useFollower } from './useFollower'
import { SessionHeader } from './header/SessionHeader'
import { ChatSettingsContext, useChatLook } from './settings/useChatLook'
import { ChatLookRoot } from './settings/ChatLookRoot'
import { AgentNavContext, AgentRunsContext, useAgentRuns, type AgentNav } from './subagents/context'
import { runPath } from './subagents/model'
import { AgentView } from './subagents/AgentView'
import { AgentBar } from './subagents/AgentBar'
import { AgentsStrip } from './subagents/AgentsStrip'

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
/** Drop a "Queuing…" row the transcript never confirmed after this long. */
const QUEUING_MS = 6_000

function Chat(p: { ctx: PluginContext; terminalId: string; providerId: string; sessionId: string; cwd: string }) {
  const { ctx, terminalId, providerId, sessionId, cwd } = p
  const { state, follower } = useFollower(ctx, providerId, sessionId, cwd)
  const look = useChatLook(ctx)
  const [pending, setPending] = useState<PendingMessage | null>(null)
  /** Sent while the agent worked: shown as "Queuing…" in the dock until the transcript queues it. */
  const [queuing, setQueuing] = useState<{ text: string; queued: number; at: number } | null>(null)

  const dropPending = useCallback(() => {
    setPending((cur) => {
      cur?.images.forEach((u) => URL.revokeObjectURL(u))
      return null
    })
  }, [])
  const queuedNow = state?.transcript.queued?.length ?? 0
  const queuedRef = useRef(queuedNow)
  queuedRef.current = queuedNow
  const onSent = useCallback((m: SentMessage) => {
    if (m.queued) {
      m.images.forEach((u) => URL.revokeObjectURL(u))
      setQueuing({ text: m.text, queued: queuedRef.current, at: Date.now() })
      return
    }
    // Every send gets an optimistic bubble until the transcript has the message.
    setPending((cur) => {
      cur?.images.forEach((u) => URL.revokeObjectURL(u))
      return { text: m.text, images: m.images, base: m.base }
    })
  }, [])
  // The queue lists it (or the agent read it right away): drop the "Queuing…" row.
  useEffect(() => {
    if (!queuing) return
    if (queuedNow > queuing.queued) {
      setQueuing(null)
      return
    }
    const t = setTimeout(() => setQueuing(null), Math.max(0, queuing.at + QUEUING_MS - Date.now()))
    return () => clearTimeout(t)
  }, [queuing, queuedNow])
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

  // Subagents: the runs of the session, and the agent drilled into (its path from the top).
  const runs = useAgentRuns(state?.transcript, state?.threads, state?.threadsRev)
  const [stack, setStack] = useState<string[]>([])
  const runsRef = useRef(runs)
  runsRef.current = runs
  const nav = useMemo<AgentNav>(() => ({ stack, open: (key) => setStack(runPath(runsRef.current, key)), to: (d) => setStack((s) => s.slice(0, d)) }), [stack])
  const drilled = stack.length > 0
  // Keep re-reading subagent files while one is open (a subagent you talk to resumes).
  useEffect(() => {
    if (!drilled || !follower) return
    follower.keepSubagentsAlive(true)
    return () => follower.keepSubagentsAlive(false)
  }, [drilled, follower])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!drilled || e.key !== 'Escape' || e.defaultPrevented) return
    const t = e.target as HTMLElement
    if ((t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') && (t as HTMLTextAreaElement).value) return
    e.preventDefault()
    nav.to(stack.length - 1)
  }

  return (
    <div className="qf-ac" data-testid="agent-chat" style={look.style} {...look.attrs} onKeyDown={onKeyDown}>
      <ChatSettingsContext.Provider value={look.settings}>
      <AgentRunsContext.Provider value={runs}>
      <AgentNavContext.Provider value={nav}>
      <SessionHeader meta={state?.transcript.meta} />
      <div className={`qf-ac__stage${drilled ? ' qf-ac__stage--drilled' : ''}`}>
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
        {drilled && <AgentView ctx={ctx} runs={runs} nav={nav} cwd={cwd} providerId={providerId} sessionId={state?.sessionId ?? sessionId} />}
      </div>
      {drilled ? (
        <AgentBar ctx={ctx} terminalId={terminalId} providerId={providerId} run={runs.byKey.get(stack[stack.length - 1])} runs={runs} onBack={() => nav.to(stack.length - 1)} />
      ) : (
        <ComposerArea
          ctx={ctx}
          terminalId={terminalId}
          providerId={providerId}
          cwd={cwd}
          transcript={state?.transcript}
          onSent={onSent}
          queuing={queuing?.text ?? null}
          // Dock rows above the approval / question slot (which ComposerArea mounts itself).
          topRows={state && <AgentsStrip ctx={ctx} terminalId={terminalId} transcript={state.transcript} threads={state.threads} />}
        />
      )}
      </AgentNavContext.Provider>
      </AgentRunsContext.Provider>
      </ChatSettingsContext.Provider>
    </div>
  )
}
