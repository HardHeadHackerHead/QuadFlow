/**
 * The scrolling transcript of one session (used by the terminal view and the session browser):
 * "load earlier", status lines, the virtualized rows (`rows/ChatList.tsx`) laid out as turns with
 * folds (`nav/timeline.ts`), find in thread (Ctrl+F, `nav/FindBar.tsx`), the turn minimap
 * (`nav/Minimap.tsx`), a "Jump to latest" button with the number of new items while scrolled up,
 * an optimistic bubble for a message just sent from the composer, and the chat's pinned pages
 * floating over it (picture-in-picture, `show/pip/PipDock.tsx`).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArtifactsPanel } from './artifacts/ArtifactsPanel'
import { RunningShell } from './rows/RunButton'
import { collectArtifacts, type Artifacts } from './artifacts/model'
import { PipDock } from './show/pip/PipDock'
import { chatKey } from './show/pip/model'
import { useRecordSession } from './gallery/indexStore'
import { onFocusRequest, pendingFocus } from './show/answers'
import type { PluginContext } from '@quadflow/plugin-api'
import { ChatList, scrollToBottom, type ChatListApi } from './rows/ChatList'
import { Images } from './rows/Images'
import { SubagentThreadsContext, type SubagentThreads } from './rows/Thread'
import { PathContext, usePathEnv } from './paths/context'
import { useFollower } from './useFollower'
import { AgentRunsContext, useAgentRuns, useAgentRunsContext } from './subagents/context'
import type { FollowState, SessionFollower } from './session'
import { computeTurns, foldable, isPrompt, keepVisible, turnOf } from './nav/turns'
import { rowIndexByItem, rowItemIds, timelineRows } from './nav/timeline'
import { isTurnOpen, setTurnOpen, useFoldVersion } from './nav/foldStore'
import { TimelineContext, type TimelineInfo } from './nav/context'
import { turnMarkdown } from './nav/markdown'
import { minimapEntries } from './nav/minimap'
import { Minimap } from './nav/MinimapRail'
import { FindBar } from './nav/FindBar'
import { taskModel } from './cards/taskModel'
import { TasksContext } from './cards/Tasks'
import type { ChatItem } from './transcript'
import { ShowContext } from './show/context'
import { agentReads } from './show/reads'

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
  /** Whether the agent is working now (terminal view); unknown (null) in the session browser. */
  working?: boolean | null
  children?: ReactNode
  /** A `! command` started from the chat, until its output is in the transcript. */
  runningShell?: { line: string; at: number } | null
  /** The Artifacts panel, when open. */
  artifacts?: Artifacts | null
  /** Show the Artifacts panel (with the chat's own artifacts; the session browser). */
  showArtifacts?: boolean
  onCloseArtifacts?: () => void
}

/** Pages "Search older" loads at most. */
const MAX_PAGES = 40

export function ChatScroll(p: ChatScrollProps) {
  const { ctx, state, follower, cwd } = p
  const scroller = useRef<HTMLDivElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const api = useRef<ChatListApi | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [find, setFind] = useState<number | null>(null)
  const [reveal, setReveal] = useState<string | null>(null)
  /** Last item seen when the user scrolled away from the bottom. */
  const seenId = useRef<string | null>(null)
  const transcript = state?.transcript
  const items = transcript?.items ?? []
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

  // Turns and rows. The transcript's arrays are mutated in place: `rev` says when they changed.
  const foldRev = useFoldVersion()
  const rev = transcript?.rev ?? 0
  const turns = useMemo(() => computeTurns(items, transcript?.turnEnds, { working: p.working }), [items, rev, transcript?.turnEnds, p.working])
  const tasks = useMemo(() => taskModel(items), [items, rev])
  const keep = useCallback((it: ChatItem) => it.id === tasks.latestId || it.id === tasks.latestTodoId, [tasks])
  const rows = useMemo(() => timelineRows(items, turns, { isOpen: isTurnOpen, keep }), [items, turns, foldRev, keep])
  const rowOfItem = useMemo(() => rowIndexByItem(rows), [rows])
  const itemIndex = useMemo(() => new Map(items.map((it, i) => [it.id, i])), [items, rev])
  const foldRows = useMemo(() => {
    const m = new Map<string, number>()
    rows.forEach((r, i) => r.kind === 'fold' && m.set(r.turn.id, i))
    return m
  }, [rows])
  const layoutRev = rev * 1000 + foldRev

  // A turn that finishes while you read further up stays open (collapsing it would move the page).
  const runningTurn = useRef<string | null>(null)
  useLayoutEffect(() => {
    const last = turns[turns.length - 1]
    const was = runningTurn.current
    runningTurn.current = last?.state === 'running' ? last.id : null
    if (was && was !== runningTurn.current && !stick.current) {
      const t = turns.find((x) => x.id === was)
      if (t && t.state !== 'running') setTurnOpen(t.id, true)
    }
  }, [turns])

  /** The row that shows item `i` (its turn's fold while the fold hides it). */
  const rowFor = useCallback(
    (i: number) => {
      const it = items[i]
      if (!it) return -1
      const r = rowOfItem.get(it.id)
      if (r !== undefined) return r
      const t = turns[turnOf(turns, i)]
      return t ? (foldRows.get(t.id) ?? -1) : -1
    },
    [items, rowOfItem, turns, foldRows],
  )
  /** Open the fold that hides item `i`. */
  const showItem = useCallback(
    (i: number) => {
      const t = turns[turnOf(turns, i)]
      const it = items[i]
      if (!t || !it || !foldable(items, t) || isTurnOpen(t)) return false
      if (i <= t.prompt || i >= t.answer || keepVisible(it) || keep(it)) return false
      setTurnOpen(t.id, true)
      return true
    },
    [items, turns, keep],
  )
  // Jump to an item (Artifacts panel): open what hides it, scroll it to the middle, flash it.
  const pendingJump = useRef<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout>>()
  const goTo = useCallback(
    (itemId: string) => {
      const i = itemIndex.get(itemId)
      if (i === undefined) return
      setReveal(itemId)
      if (showItem(i)) {
        pendingJump.current = itemId // its turn opens: jump once the rows are there
        return
      }
      const row = rowFor(i)
      if (row < 0) return
      api.current?.scrollToRow(row, 'center')
      const rowId = rows[row]?.id
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => {
        const el = rowId ? api.current?.element(rowId) : null
        if (!el) return
        el.classList.remove('qf-ac__artsflash')
        void el.offsetWidth
        el.classList.add('qf-ac__artsflash')
      }, 180)
    },
    [itemIndex, showItem, rowFor, rows],
  )
  useEffect(() => {
    const id = pendingJump.current
    if (!id) return
    pendingJump.current = null
    goTo(id)
  }, [rows, goTo])
  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const firstVisibleItem = useCallback(() => {
    const a = api.current
    if (!a) return 0
    const { offs } = a.layout()
    const top = a.viewport().top
    let r = 0
    while (r < rows.length - 1 && offs[r + 1] <= top) r++
    for (let k = r; k < rows.length; k++) {
      const ids = rowItemIds(rows[k])
      if (ids.length) return itemIndex.get(ids[0]) ?? 0
    }
    return items.length
  }, [rows, itemIndex, items.length])

  const timeline = useMemo<TimelineInfo>(
    () => ({
      turnText: (id) => {
        const i = itemIndex.get(id)
        if (i === undefined) return null
        const t = turns[turnOf(turns, i)]
        if (!t || t.prompt < 0 || t.answer >= t.end) return null
        // The last text of the answer carries "Copy turn".
        let last = -1
        for (let k = t.end - 1; k >= t.answer; k--)
          if (items[k].kind === 'assistant') {
            last = k
            break
          }
        return last === i ? turnMarkdown(items, t, cwd) : null
      },
    }),
    [itemIndex, turns, items, cwd],
  )

  const mm = useMemo(() => {
    const entries = minimapEntries(items, turns)
    return { entries, rowIndex: entries.map((e) => rowOfItem.get(e.itemId) ?? -1) }
  }, [items, turns, rowOfItem])

  // What the session produced: the pinned pages, the Artifacts panel, the project gallery's index.
  const arts = useMemo(() => collectArtifacts(items), [items, rev])
  const recordRef = useMemo(
    () => ({ providerId: p.providerId, sessionId: state?.sessionId ?? p.sessionId, title: transcript?.meta?.title ?? firstPrompt(items) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.providerId, state?.sessionId, p.sessionId, transcript?.meta?.title, items.length > 0],
  )
  useRecordSession(ctx, paths.env.projectRoot, status0(state) ? recordRef : null, arts)
  // "Show it in its chat" (gallery) / "Go there" (a waiting page): scroll to the page's item, so its
  // card mounts and takes the focus (the list mounts only rows near the view).
  useEffect(() => {
    const go = (id: string) => {
      const pg = arts.pages.find((x) => x.id === id)
      if (pg) goTo(pg.itemId)
    }
    const pending = pendingFocus()
    if (pending) go(pending)
    return onFocusRequest(go)
  }, [arts, goTo])

  // Ctrl+F anywhere in the chat (the composer included) opens find.
  useEffect(() => {
    const root = wrap.current?.closest('.qf-ac') as HTMLElement | null
    if (!root) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        // Not in a subagent view on top of the timeline.
        if (wrap.current && getComputedStyle(wrap.current).visibility === 'hidden') return
        e.preventDefault()
        e.stopPropagation()
        setFind((n) => (n ?? 0) + 1)
      }
    }
    root.addEventListener('keydown', onKey)
    return () => root.removeEventListener('keydown', onKey)
  }, [])

  const loadAll = useCallback(async () => {
    if (!follower) return
    // `loadEarlier` is false once there is nothing older.
    for (let n = 0; n < MAX_PAGES; n++) if (!(await follower.loadEarlier())) break
  }, [follower])

  // A subagent thread lookup that changes whenever a thread does (cards re-render on its identity).
  const threadMap = state?.threads
  const threadsRev = state?.threadsRev ?? 0
  const threads = useMemo<SubagentThreads>(() => (id) => threadMap?.get(id) ?? null, [threadMap, threadsRev])
  // The subagent runs: the chat's (terminal view), else this transcript's own (session browser).
  const outerRuns = useAgentRunsContext()
  const ownRuns = useAgentRuns(outerRuns ? null : transcript, outerRuns ? null : threadMap, threadsRev)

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
  useEffect(() => {
    if (p.runningShell) scrollToBottom(scroller.current, stick)
  }, [p.runningShell])
  const prompts = items.reduce((n, it) => n + (isPrompt(it) ? 1 : 0), 0)

  return (
    <div className="qf-ac__scrollwrap" ref={wrap}>
      <div className="qf-ac__scroll" ref={scroller} tabIndex={-1} data-testid="agent-chat-scroll">
        {state?.hasEarlier && (
          <button className="qf-ac__earlier" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
            {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {status.kind === 'resolving' && <p className="qf-ac__status">Opening the session…</p>}
        {status.kind === 'waiting' && <p className="qf-ac__status">Waiting for the agent to start the session…</p>}
        {status.kind === 'error' && <p className="qf-ac__status qf-ac__status--error">{status.message}</p>}
        {status.kind === 'live' && items.length === 0 && !pending && (
          <div className="qf-ac__emptystate" data-testid="agent-chat-emptystate">
            <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden>
              <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0A2 2 0 0 1 5 13z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
            <p>{p.emptyText}</p>
          </div>
        )}
        <PathContext.Provider value={paths}>
          <SubagentThreadsContext.Provider value={threads}>
            <AgentRunsContext.Provider value={outerRuns ?? ownRuns}>
              <TimelineContext.Provider value={timeline}>
              <TasksContext.Provider value={tasks}>
                <ChatList items={items} rows={rows} cwd={cwd} scroller={scroller} stick={stick} onStickChange={onStickChange} api={api} reveal={reveal} />
              </TasksContext.Provider>
              </TimelineContext.Provider>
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
        {p.runningShell && <RunningShell line={p.runningShell.line} at={p.runningShell.at} />}
        {p.children}
      </div>
      {prompts >= 3 && <Minimap entries={mm.entries} rowIndex={mm.rowIndex} api={api} scroller={scroller} rev={layoutRev} />}
      {find !== null && (
        <FindBar
          items={items}
          cwd={cwd}
          api={api}
          scroller={scroller}
          rowFor={rowFor}
          rowId={(i) => rows[i]?.id ?? null}
          showItem={showItem}
          setReveal={setReveal}
          firstVisibleItem={firstVisibleItem}
          hasEarlier={!!state?.hasEarlier}
          loadAll={loadAll}
          rev={layoutRev}
          focusKey={find}
          onClose={() => {
            setFind(null)
            scroller.current?.focus({ preventScroll: true })
          }}
        />
      )}
      {(p.artifacts || p.showArtifacts) && <ArtifactsPanel artifacts={arts} ctx={ctx} env={paths.env} onJump={goTo} onClose={() => p.onCloseArtifacts?.()} />}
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
      <PathContext.Provider value={paths}>
        <PipDock
          ctx={ctx}
          projectRoot={paths.env.projectRoot}
          home={paths.env.home}
          pages={arts.pages}
          onJump={goTo}
          chatKey={chatKey(p.providerId, state?.sessionId ?? p.sessionId)}
        />
      </PathContext.Provider>
    </div>
  )
}

/** A whole session, read-only (the session browser). */
export function SessionTranscript(p: { ctx: PluginContext; providerId: string; sessionId: string; cwd: string; home: string | null; showArtifacts?: boolean; onCloseArtifacts?: () => void }) {
  const { state, follower } = useFollower(p.ctx, p.providerId, p.sessionId, p.cwd)
  // No composer here (terminalId null): pages offer no "Tell the agent", but still know their reads.
  const show = useMemo(
    () => ({ terminalId: null, reads: agentReads(state?.transcript.items ?? []), agent: { providerId: p.providerId, sessionId: p.sessionId } }),
    [state?.transcript, p.providerId, p.sessionId],
  )
  return (
    <ShowContext.Provider value={show}>
      <ChatScroll ctx={p.ctx} providerId={p.providerId} sessionId={p.sessionId} cwd={p.cwd} state={state} follower={follower} home={p.home} emptyText="This session has no messages." showArtifacts={p.showArtifacts} onCloseArtifacts={p.onCloseArtifacts} />
    </ShowContext.Provider>
  )
}

/** The session's transcript was read (record it in the gallery index only then). */
const status0 = (state: FollowState | null) => state?.status.kind === 'live'

/** A session's name when it has no title: its first prompt, short. */
function firstPrompt(items: readonly ChatItem[]): string | null {
  const u = items.find((it) => it.kind === 'user' && it.text.trim())
  const t = u && u.kind === 'user' ? u.text.replace(/\s+/g, ' ').trim() : ''
  return t ? (t.length > 80 ? `${t.slice(0, 79)}…` : t) : null
}
