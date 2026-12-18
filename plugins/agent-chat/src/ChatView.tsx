/**
 * The Agent Chat tile. As a terminal view: the agent session running in the terminal, as a chat,
 * with a composer that types into the terminal. Opened on its own (Tools menu): the session
 * browser — recent sessions of the project, read-only, resumable in a terminal.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { terminalViewContext, type AgentBinding, type PluginContext, type TileProps } from '@quadflow/plugin-api'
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
import { useLive } from './header/useLive'
import { renameCommand } from './header/data'
import { useRewind } from './nav/RewindDialog'
import { ChatActionsContext } from './nav/actions'
import { encodeMessage } from './interaction/input'
import { collectArtifacts } from './artifacts/model'
import { ResumeDock } from './composer/ResumeDock'
import { ShowContext } from './show/context'
import { agentReads, type AgentReads } from './show/reads'
import { openGallery } from './show/popout'

/** The longest a Run command is shown as running without its output arriving. */
const RUNNING_SHELL_MS = 30 * 60 * 1000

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
  return <Chat key={agent.sessionId} ctx={ctx} terminalId={term.id} providerId={agent.providerId} sessionId={agent.sessionId} cwd={term.cwd} binding={agent} resumePending={!!term.resumePending} />
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="qf-ac qf-ac--empty" data-testid="agent-chat-empty">
      <p>{children}</p>
    </div>
  )
}

/** Approval modes worth naming on the Resume button (the session resumes in them). */
const ELEVATED: Partial<Record<string, string>> = { bypass: 'Bypass', auto: 'Auto' }

/** Drop an optimistic message the transcript never confirmed after this long. */
const PENDING_MS = 20_000
/** Drop a "Queuing…" row the transcript never confirmed after this long. */
const QUEUING_MS = 6_000

function Chat(p: { ctx: PluginContext; terminalId: string; providerId: string; sessionId: string; cwd: string; binding: AgentBinding; resumePending: boolean }) {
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
  // The Artifacts panel: what the session produced (files, pages, images, published links).
  const [artsOpen, setArtsOpen] = useState(false)
  const artItems = state?.transcript.items
  const artRev = state?.transcript.rev ?? 0
  const artifacts = useMemo(() => collectArtifacts(artItems ?? []), [artItems, artRev])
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

  // Timeline (src/nav/): live status, rewind / edit & resend, rename.
  const live = useLive(ctx, terminalId, state?.transcript)
  // Pages' answers as this chat's transcript tells them (a wait running or stopped, a read, a mention).
  const readsKey = useRef<{ key: string; map: ReadonlyMap<string, AgentReads> }>({ key: '', map: new Map() })
  const reads = useMemo(() => {
    const map = agentReads(state?.transcript.items ?? [])
    const key = JSON.stringify([...map])
    if (key !== readsKey.current.key) readsKey.current = { key, map }
    return readsKey.current.map
  }, [state?.transcript])
  const showSession = state?.sessionId ?? sessionId
  const showCtx = useMemo(() => ({ terminalId, reads, agent: { providerId, sessionId: showSession ?? null } }), [terminalId, reads, providerId, showSession])
  const rewind = useRewind({ ctx, terminalId, providerId, transcript: state?.transcript, cwd })
  // Rows' actions: rewind, and "Run" on `! command` lines (Claude Code's shell prefix).
  // A `! command` started from Run: Claude Code writes it and its output to the transcript only
  // when it finishes, so the chat shows it as running until then.
  const doneShells = (state?.transcript.items ?? []).reduce((n, it) => n + (it.kind === 'shell' && it.done ? 1 : 0), 0)
  const [runningShell, setRunningShell] = useState<{ line: string; at: number; base: number } | null>(null)
  const doneShellsRef = useRef(doneShells)
  doneShellsRef.current = doneShells
  useEffect(() => {
    if (runningShell && doneShells > runningShell.base) setRunningShell(null)
  }, [runningShell, doneShells])
  useEffect(() => {
    if (!runningShell) return
    const t = setTimeout(() => setRunningShell(null), Math.max(0, runningShell.at + RUNNING_SHELL_MS - Date.now()))
    return () => clearTimeout(t)
  }, [runningShell])
  const runLine = useCallback(
    async (line: string) => {
      if (!live.watch) return false
      try {
        await live.watch.send(encodeMessage(line), { clearDraft: true })
        setRunningShell({ line, at: Date.now(), base: doneShellsRef.current })
        return true
      } catch {
        return false
      }
    },
    [live.watch],
  )
  const claudeChat = providerId === 'claude-code'
  const actions = useMemo(
    () => ({ ...rewind.actions, run: claudeChat ? runLine : undefined, canRun: claudeChat && !!live.idleTyping }),
    [rewind.actions, claudeChat, runLine, live.idleTyping],
  )
  const rename = useCallback(
    async (name: string) => {
      const cmd = renameCommand(name)
      if (!cmd || !live.watch) return false
      try {
        await live.watch.send(encodeMessage(cmd), { clearDraft: true })
        return true
      } catch {
        return false
      }
    },
    [live.watch],
  )

  return (
    <div className="qf-ac" data-testid="agent-chat" style={look.style} {...look.attrs} onKeyDown={onKeyDown}>
      <ChatActionsContext.Provider value={actions}>
      <ChatSettingsContext.Provider value={look.settings}>
      <AgentRunsContext.Provider value={runs}>
      <AgentNavContext.Provider value={nav}>
      <SessionHeader
        meta={state?.transcript.meta}
        ctx={ctx}
        items={state?.transcript.items}
        providerId={providerId}
        sessionId={state?.sessionId ?? sessionId}
        cwd={cwd}
        terminalId={terminalId}
        homePath={() => follower?.homePath ?? null}
        status={live.status}
        onRename={providerId === 'claude-code' && live.idleTyping ? rename : null}
        artifacts={{ count: artifacts.total, open: artsOpen, onToggle: () => setArtsOpen((v) => !v) }}
        onGallery={() => void openGallery(ctx).catch((e: unknown) => ctx.notifications.toast({ kind: 'error', title: 'Could not open the gallery', body: e instanceof Error ? e.message : String(e), actions: [{ label: 'Retry', command: 'agent-chat/open-gallery', icon: 'refresh', primary: true }], duration: 8000 }))}
      />
      {rewind.dialog}
      <div className={`qf-ac__stage${drilled ? ' qf-ac__stage--drilled' : ''}`}>
        <ShowContext.Provider value={showCtx}>
        <ChatScroll
          ctx={ctx}
          providerId={providerId}
          sessionId={sessionId}
          cwd={cwd}
          state={state}
          follower={follower}
          pending={pending}
          runningShell={runningShell}
          working={live.status === 'unknown' ? null : live.working || live.status === 'waiting'}
          emptyText="No messages yet — type below to talk to the agent."
          artifacts={artsOpen ? artifacts : null}
          onCloseArtifacts={() => setArtsOpen(false)}
        />
        </ShowContext.Provider>
        {drilled && <AgentView ctx={ctx} runs={runs} nav={nav} cwd={cwd} providerId={providerId} sessionId={state?.sessionId ?? sessionId} />}
      </div>
      {p.resumePending && !drilled ? (
        // Restored after a restart: the agent is not running in the terminal yet (nothing to type to).
        <ResumeDock
          title="This session isn't running"
          detail="QuadFlow restarted. Resume to pick up where you left off in this terminal."
          tag={ELEVATED[p.binding.approvalMode ?? 'default'] ?? null}
          onResume={async () => {
            const b = p.binding
            await ctx.agents.launch({
              providerId: b.providerId,
              terminalId,
              placement: 'terminal',
              cwd,
              resumeSessionId: sessionId,
              model: b.model ?? null,
              effort: b.effort ?? null,
              approvalMode: b.approvalMode ?? 'default',
              role: b.role ?? null,
              roleLabel: b.roleLabel ?? null,
              missionId: b.missionId ?? null,
              memberId: b.memberId ?? null,
              syncEnabled: b.syncEnabled ?? true,
            })
          }}
        />
      ) : drilled ? (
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
      </ChatActionsContext.Provider>
    </div>
  )
}
