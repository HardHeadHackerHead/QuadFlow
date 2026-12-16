/**
 * Agent Chat opened on its own (not as a terminal view): the recent agent sessions of the current
 * project, newest first. Pick one to read it as a chat (read-only, follows it live); "Resume session" at the
 * bottom launches the agent resuming that session in a new terminal (`agents.launch` with `resumeSessionId`).
 * The picked session is saved in the tile's state.
 */
import { useCallback, useEffect, useState } from 'react'
import type { JsonValue, PluginContext, TileProps } from '@quadflow/plugin-api'
import { SessionTranscript } from '../ChatScroll'
import { ResumeDock } from '../composer/ResumeDock'
import { rememberHome } from '../paths/context'
import { formatSize } from './parse'
import { listSessions, readTitle, type BrowserSession } from './sessions'
import { openGallery } from '../show/popout'

const PROVIDER_LABEL: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }

interface Picked {
  providerId: string
  sessionId: string
  cwd: string
  title?: string | null
}

function pickedFrom(state: JsonValue): Picked | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null
  const b = (state as Record<string, unknown>).browse as Record<string, unknown> | undefined
  if (!b || typeof b.providerId !== 'string' || typeof b.sessionId !== 'string' || typeof b.cwd !== 'string') return null
  return { providerId: b.providerId, sessionId: b.sessionId, cwd: b.cwd, title: typeof b.title === 'string' ? b.title : null }
}

function when(ms: number): string {
  if (!ms) return ''
  const d = Date.now() - ms
  if (d < 60_000) return 'just now'
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`
  if (d < 7 * 86_400_000) return `${Math.floor(d / 86_400_000)} d ago`
  return new Date(ms).toLocaleDateString()
}

export function SessionBrowser({ ctx, instance, setState, setTitle }: TileProps) {
  const [project, setProject] = useState(() => ctx.project.current())
  useEffect(() => ctx.project.onDidChange(setProject), [ctx])
  const [picked, setPicked] = useState<Picked | null>(() => pickedFrom(instance.state))
  const [home, setHome] = useState<string | null>(null)

  const pick = useCallback(
    (s: Picked | null) => {
      setPicked(s)
      setState(s ? { browse: { providerId: s.providerId, sessionId: s.sessionId, cwd: s.cwd, title: s.title ?? null } } : {})
      setTitle(s?.title ? `Chat · ${s.title}` : 'Agent Chat')
    },
    [setState, setTitle],
  )

  if (!project) {
    return (
      <div className="qf-ac qf-ac--empty" data-testid="agent-chat-empty">
        <p>Open a project to browse its agent sessions, or open Agent Chat from a terminal tile's toolbar.</p>
      </div>
    )
  }
  if (picked) return <Reader ctx={ctx} session={picked} home={home} onBack={() => pick(null)} />
  return <SessionList ctx={ctx} projectRoot={project.root} onPick={pick} onHome={setHome} />
}

function SessionList(p: { ctx: PluginContext; projectRoot: string; onPick: (s: Picked) => void; onHome: (h: string) => void }) {
  const { ctx, projectRoot, onPick, onHome } = p
  const [sessions, setSessions] = useState<BrowserSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    setError(null)
    listSessions(ctx, projectRoot).then(
      async (r) => {
        if (!live) return
        if (r.home) {
          rememberHome(r.home)
          onHome(r.home)
        }
        setSessions(r.sessions)
        // Titles: a few KB per file, a few at a time.
        const list = r.sessions.map((s) => ({ ...s }))
        for (let i = 0; i < list.length && live; i += 6) {
          await Promise.all(list.slice(i, i + 6).map(async (s) => (s.title = await readTitle(ctx, s).catch(() => null))))
          if (live) setSessions(list.map((s) => ({ ...s })))
        }
      },
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [ctx, projectRoot, reload, onHome])

  return (
    <div className="qf-ac qf-ac--browser" data-testid="agent-chat-browser">
      <div className="qf-ac__bhead">
        <span className="qf-ac__btitle">Agent sessions</span>
        <span className="qf-ac__bsub" title={projectRoot}>
          {projectRoot}
        </span>
        <button className="qf-ac__bbtn" onClick={() => setReload((n) => n + 1)} title="Refresh">
          Refresh
        </button>
      </div>
      <div className="qf-ac__scroll">
        {error && <p className="qf-ac__status qf-ac__status--error">{error}</p>}
        {!error && sessions === null && <p className="qf-ac__status">Looking for sessions…</p>}
        {sessions?.length === 0 && (
          <p className="qf-ac__status">No Claude Code or Codex sessions for this project yet. Open Agent Chat from an agent terminal's toolbar to follow a running session.</p>
        )}
        {sessions && sessions.length > 0 && (
          <ul className="qf-ac__slist">
            {sessions.map((s) => (
              <li key={`${s.providerId}:${s.sessionId}`}>
                <button
                  className="qf-ac__sitem"
                  onClick={() => onPick({ providerId: s.providerId, sessionId: s.sessionId, cwd: s.cwd, title: s.title })}
                  title={s.sessionId}
                  data-testid="agent-chat-session"
                >
                  <span className="qf-ac__sname">{s.title === undefined ? '…' : s.title || `Session ${s.sessionId.slice(0, 8)}`}</span>
                  <span className="qf-ac__smeta">
                    <span className="qf-ac__sprov">{PROVIDER_LABEL[s.providerId] ?? s.providerId}</span>
                    <span>{when(s.modifiedAt)}</span>
                    <span>{formatSize(s.size)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function Reader(p: { ctx: PluginContext; session: Picked; home: string | null; onBack: () => void }) {
  const { ctx, session, home, onBack } = p
  const name = PROVIDER_LABEL[session.providerId] ?? session.providerId
  const [arts, setArts] = useState(false)
  const resume = async () => {
    try {
      await ctx.agents.launch({ providerId: session.providerId, resumeSessionId: session.sessionId, cwd: session.cwd })
    } catch (e) {
      ctx.notifications.toast({ kind: 'error', title: 'Could not resume the session', body: e instanceof Error ? e.message : String(e) })
      throw e
    }
  }
  return (
    <div className="qf-ac" data-testid="agent-chat-reader">
      <div className="qf-ac__bhead">
        <button className="qf-ac__bbtn" onClick={onBack} title="All sessions">
          ← Sessions
        </button>
        <span className="qf-ac__btitle" title={session.sessionId}>
          {session.title || `${name} session`}
        </span>
        <span className="qf-ac__bspacer" />
        <button className={`qf-ac__hartsbtn${arts ? ' qf-ac__hartsbtn--open' : ''}`} onClick={() => setArts((v) => !v)} aria-expanded={arts} title="Artifacts: pages, images, links and files this session produced" data-testid="agent-chat-artifacts-button">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M2.5 4.5 8 2l5.5 2.5v7L8 14l-5.5-2.5zM2.5 4.5 8 7l5.5-2.5M8 7v7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          Artifacts
        </button>
        <button className="qf-ac__hartsbtn qf-ac__hgallery" onClick={() => void openGallery(ctx).catch(() => undefined)} title="Gallery: pages, images and links of every session of this project" aria-label="Open the gallery" data-testid="agent-chat-gallery-button">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      <SessionTranscript key={`${session.providerId}:${session.sessionId}`} ctx={ctx} providerId={session.providerId} sessionId={session.sessionId} cwd={session.cwd} home={home} showArtifacts={arts} onCloseArtifacts={() => setArts(false)} />
      <ResumeDock title="Reading this session" detail={`Resume to keep talking to ${name}: it continues this session in a new terminal.`} onResume={resume} />
    </div>
  )
}
