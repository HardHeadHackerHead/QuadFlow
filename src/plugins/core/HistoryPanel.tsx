/**
 * The History tile of the built-in core plugin (pane or flyout): one project's agent sessions,
 * named and grouped, with what each open one is doing right now.
 *
 * - Sessions: core's scanner (`agentsSessionsList`) per provider for the chosen project's root,
 *   plus sessions open in a terminal there that the scanner has not seen yet.
 * - Names: ./historyModel.ts `resolveName` (a rename, the terminal's title, a title QuadFlow
 *   saved (./sessionTitles.ts), the agent's own title, the first prompt).
 * - Previews: the provider's `sessionInfo` hook (API 1.6), read a few at a time, newest first,
 *   cached per file size + mtime for the session of the app.
 * - Live state: the terminal's attention / idle / exit flags.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { Icon, IconButton, SearchInput, Select, Spinner } from '@quadflow/ui'
import type { AgentSessionInfo } from '../../generated/bindings'
import { commands } from '../../generated/bindings'
import { call } from '../../lib/core'
import { launchAgent } from '../../agents/launch'
import { providerSessionInfo } from '../../agents/providerRegistry'
import { ensureProviders, providerColor, providerShortName, useAgentProviders } from '../../agents/providers'
import { useTerminalStore } from '../../stores/terminalStore'
import { useProjectStore } from '../../stores/projectStore'
import { useOptionalPlugin } from '../optional'
import { runPluginCommand } from '../commands'
import { activateTool, ensureToolConfig } from '../tools'
import {
  LIVE_LABEL,
  groupRows,
  inProject,
  liveState,
  resolveName,
  timeAgo,
  visibleRows,
  type HistoryRow,
  type LiveState,
  type Preview,
} from './historyModel'
import { clearTitle, saveTitle, sessionKey, useSavedTitles } from './sessionTitles'

declare global {
  interface Window {
    /** E2E seam (scripts/ui/history.test.mjs): a provider's sessions of a project, instead of reading agent folders. */
    __QF_TEST_AGENT_SESSIONS__?: (providerId: string, projectRoot: string) => AgentSessionInfo[] | Promise<AgentSessionInfo[]>
  }
}

const listSessions = (providerId: string, root: string): Promise<AgentSessionInfo[]> =>
  window.__QF_TEST_AGENT_SESSIONS__
    ? Promise.resolve(window.__QF_TEST_AGENT_SESSIONS__(providerId, root))
    : call(commands.agentsSessionsList(providerId, root))

/** How often the list is re-read while the tile is visible (sessions grow while agents run). */
const POLL_MS = 15_000
/** `sessionInfo` hooks run at once. */
const PREVIEW_CONCURRENCY = 4
const CURRENT = '__current__'

/** Previews for the whole app session, keyed by session; valid while the file's size + mtime match. */
const previewCache = new Map<string, { sig: string; preview: Preview | null }>()
const sigOf = (s: AgentSessionInfo) => `${s.sizeBytes}:${s.modifiedAt}`

const LIVE_DOT: Record<LiveState, string> = {
  attention: 'bg-amber-400 animate-pulse',
  running: 'bg-emerald-400 animate-pulse',
  idle: 'bg-sky-400',
  ended: 'bg-vibe-muted',
  closed: '',
}
const LIVE_TEXT: Record<LiveState, string> = {
  attention: 'text-amber-400',
  running: 'text-emerald-400',
  idle: 'text-sky-400',
  ended: 'text-vibe-muted',
  closed: '',
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export default function HistoryPanel({ mode, visible, close }: Pick<TileProps, 'mode' | 'visible' | 'close'>) {
  const providers = useAgentProviders()
  const terminals = useTerminalStore((s) => s.terminals)
  const setActiveTerminal = useTerminalStore((s) => s.setActiveTerminal)
  const updateTerminal = useTerminalStore((s) => s.updateTerminal)
  const projects = useProjectStore((s) => s.projects)
  const activeProject = useProjectStore((s) => s.activeProject)
  const globalWorkingDirectory = useTerminalStore((s) => s.globalWorkingDirectory)
  const saved = useSavedTitles((s) => s.titles)
  const agentChat = useOptionalPlugin('agent-chat')
  const semanticSearch = useOptionalPlugin('semantic-search')

  const [projectChoice, setProjectChoice] = useState<string>(CURRENT)
  const root = projectChoice === CURRENT ? activeProject?.workingDirectory || globalWorkingDirectory : projectChoice
  const [sessions, setSessions] = useState<AgentSessionInfo[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, Preview | null>>({})
  const [query, setQuery] = useState('')
  const [showEmpty, setShowEmpty] = useState(false)
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const loadSeq = useRef(0)

  // ---- sessions of the project ----
  const load = useCallback(async () => {
    if (!root) return
    const seq = ++loadSeq.current
    setLoading(true)
    try {
      const list = await ensureProviders()
      const perProvider = await Promise.all(list.map((p) => listSessions(p.id, root).catch(() => [] as AgentSessionInfo[])))
      if (seq !== loadSeq.current) return
      setSessions(perProvider.flat())
      setError(null)
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false)
        setNow(Date.now())
      }
    }
  }, [root])

  useEffect(() => {
    setSessions(null)
    setPreviews({})
    void load()
  }, [load])

  useEffect(() => {
    if (!visible) return
    const t = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(t)
  }, [visible, load])

  // ---- previews, newest first, a few at a time ----
  useEffect(() => {
    if (!sessions) return
    let live = true
    const todo: AgentSessionInfo[] = []
    const ready: Record<string, Preview | null> = {}
    for (const s of [...sessions].sort((a, b) => b.modifiedAt - a.modifiedAt)) {
      const key = sessionKey(s.providerId, s.id)
      const hit = previewCache.get(key)
      if (hit && hit.sig === sigOf(s)) ready[key] = hit.preview
      else todo.push(s)
    }
    setPreviews(ready)
    let next = 0
    const worker = async () => {
      while (live && next < todo.length) {
        const s = todo[next++]
        const key = sessionKey(s.providerId, s.id)
        const preview = await providerSessionInfo(s).catch(() => null)
        previewCache.set(key, { sig: sigOf(s), preview })
        if (live) setPreviews((p) => ({ ...p, [key]: preview }))
      }
    }
    void Promise.all(Array.from({ length: PREVIEW_CONCURRENCY }, worker))
    return () => {
      live = false
    }
  }, [sessions])

  // ---- rows ----
  const rows = useMemo<HistoryRow[]>(() => {
    if (!root) return []
    const open = new Map<string, { terminalId: string; title: string | null; flags: Parameters<typeof liveState>[0]; cwd: string }>()
    terminals.forEach((t, terminalId) => {
      const a = t.agent
      if (!a?.sessionId) return
      open.set(sessionKey(a.providerId, a.sessionId), {
        terminalId,
        title: t.titleSource && t.titleSource !== 'default' ? t.title : null,
        flags: t,
        cwd: t.workingDirectory,
      })
    })
    const out: HistoryRow[] = []
    const seen = new Set<string>()
    const make = (key: string, providerId: string, sessionId: string, cwd: string | null, modifiedAt: number, sizeBytes: number): HistoryRow => {
      const o = open.get(key)
      const pv = previews[key]
      const name = resolveName({ saved: saved[key], terminalTitle: o?.title, preview: pv })
      const prompt = pv?.firstPrompt ?? null
      return {
        key,
        providerId,
        sessionId,
        cwd,
        modifiedAt,
        sizeBytes,
        live: liveState(o?.flags),
        terminalId: o?.terminalId ?? null,
        name,
        subtitle: prompt && prompt !== name.name ? prompt : null,
        empty: !o && !!pv?.empty && !saved[key],
        pending: !(key in previews),
      }
    }
    for (const s of sessions ?? []) {
      const key = sessionKey(s.providerId, s.id)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(make(key, s.providerId, s.id, s.cwd ?? null, s.modifiedAt, s.sizeBytes))
    }
    // Open in a terminal here but not on disk yet (a session that just started).
    for (const [key, o] of open) {
      if (seen.has(key) || !inProject(o.cwd, root)) continue
      const [providerId, ...rest] = key.split(':')
      out.push(make(key, providerId, rest.join(':'), o.cwd, now, 0))
    }
    return out
  }, [root, sessions, previews, terminals, saved, now])

  const shown = useMemo(() => visibleRows(rows, { query, showEmpty }), [rows, query, showEmpty])
  const groups = useMemo(() => groupRows(shown, now), [shown, now])
  const hiddenEmpty = rows.filter((r) => r.live === 'closed' && r.empty).length
  const openCount = rows.filter((r) => r.live !== 'closed').length

  // ---- actions ----
  const done = () => {
    if (mode === 'flyout') close()
  }
  const openRow = async (r: HistoryRow) => {
    if (r.terminalId) {
      setActiveTerminal(r.terminalId)
      done()
      return
    }
    try {
      await launchAgent({
        providerId: r.providerId,
        resumeSessionId: r.sessionId,
        projectRoot: root,
        cwd: r.cwd || root,
        terminal: { originalPrompt: `[Resumed] ${r.name.name}` },
      })
      done()
    } catch (e) {
      console.error('[history] resume failed:', e)
    }
  }
  const readInChat = async (r: HistoryRow) => {
    try {
      const config = await ensureToolConfig('agent-chat', 'chat')
      await activateTool(config, {
        mode: 'pane',
        state: { browse: { providerId: r.providerId, sessionId: r.sessionId, cwd: r.cwd || root, title: r.name.from === 'none' ? null : r.name.name } },
      })
      done()
    } catch (e) {
      console.error('[history] open in Agent Chat failed:', e)
    }
  }
  const commitRename = (r: HistoryRow, value: string) => {
    const t = value.trim()
    setEditing(null)
    if (!t) {
      clearTitle(r.key)
      return
    }
    if (t === r.name.name) return
    saveTitle(r.key, t, 'manual')
    if (r.terminalId) updateTerminal(r.terminalId, { title: t, titleSource: 'manual' })
  }
  const copyId = (r: HistoryRow) => {
    void navigator.clipboard.writeText(r.sessionId).then(
      () => {
        setCopied(r.key)
        setTimeout(() => setCopied((c) => (c === r.key ? null : c)), 1500)
      },
      () => undefined,
    )
  }

  const projectOptions = useMemo(() => {
    const cur = activeProject ? `Current project · ${activeProject.name}` : 'Current project'
    const others = [...projects]
      .filter((p) => !activeProject || p.id !== activeProject.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((p) => ({ value: p.workingDirectory, label: p.name }))
    return [{ value: CURRENT, label: cur }, ...others]
  }, [projects, activeProject])

  // ---- render ----
  return (
    <div className="h-full flex flex-col bg-vibe-surface text-vibe-text min-h-0" data-testid="history-panel">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-vibe-border flex-wrap">
        <div className="min-w-0 flex-1 max-w-[360px]">
          <Select size="sm" aria-label="Project" value={projectChoice} options={projectOptions} onChange={(v) => setProjectChoice(v)} />
        </div>
        <span className="flex-1" />
        <IconButton label="Refresh" onClick={() => void load()} data-testid="history-refresh">
          <Icon name="refresh" className={loading ? 'animate-spin' : undefined} />
        </IconButton>
      </div>
      <div className="px-3 py-2 border-b border-vibe-border">
        <SearchInput value={query} onChange={setQuery} placeholder="Search names and first prompts…" aria-label="Search sessions" data-testid="history-search" />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto" data-testid="history-list">
        {!root ? (
          <p className="px-4 py-8 text-center text-sm text-vibe-muted">Open a project to see its agent sessions.</p>
        ) : sessions === null && !error ? (
          <div className="flex flex-col items-center gap-2 py-10 text-sm text-vibe-muted">
            <Spinner size="sm" label="Loading sessions" />
            Loading sessions…
          </div>
        ) : error && !sessions ? (
          <p className="px-4 py-8 text-center text-sm text-vibe-muted">Could not read sessions: {error}</p>
        ) : groups.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-vibe-muted" data-testid="history-empty">
            {query ? `No session matches “${query}”.` : rows.length ? 'Only empty sessions here.' : 'No agent sessions in this project yet.'}
          </p>
        ) : (
          groups.map((g) => (
            <section key={g.id} data-testid="history-group" data-group={g.id}>
              <h3 className="sticky top-0 z-[1] bg-vibe-surface/95 backdrop-blur px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-vibe-muted">
                {g.label} <span className="font-normal">· {g.rows.length}</span>
              </h3>
              {g.rows.map((r) => {
                const p = providers.find((x) => x.id === r.providerId)
                const color = providerColor(p)
                const isEditing = editing?.key === r.key
                return (
                  <div
                    key={r.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => !isEditing && void openRow(r)}
                    onKeyDown={(e: KeyboardEvent) => {
                      if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        void openRow(r)
                      }
                    }}
                    title={r.terminalId ? 'Go to its terminal' : 'Resume in a new terminal'}
                    className={`group relative flex gap-3 px-3 py-2 cursor-pointer outline-none focus-visible:bg-vibe-border/60 hover:bg-vibe-border/40 ${
                      r.live !== 'closed' ? 'bg-vibe-primary/5' : ''
                    }`}
                    data-testid="history-row"
                    data-live={r.live}
                    data-name-from={r.name.from}
                  >
                    <div className="mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} aria-label={providerShortName(p, r.providerId)} />
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <input
                          autoFocus
                          className="w-full rounded border border-vibe-primary bg-vibe-bg px-1.5 py-0.5 text-sm text-vibe-text outline-none"
                          value={editing.value}
                          aria-label="Session name"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setEditing({ key: r.key, value: e.target.value })}
                          onKeyDown={(e) => {
                            e.stopPropagation()
                            if (e.key === 'Enter') commitRename(r, editing.value)
                            if (e.key === 'Escape') setEditing(null)
                          }}
                          onBlur={() => commitRename(r, editing.value)}
                          data-testid="history-rename-input"
                        />
                      ) : (
                        <div className={`truncate text-sm ${r.name.from === 'none' ? 'italic text-vibe-muted' : ''}`} title={r.name.name} data-testid="history-name">
                          {r.pending && r.name.from === 'none' ? <span className="text-vibe-muted">Reading…</span> : r.name.name}
                        </div>
                      )}
                      {r.subtitle && !isEditing && <div className="truncate text-xs text-vibe-muted" title={r.subtitle}>{r.subtitle}</div>}
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-vibe-muted">
                        {r.live !== 'closed' && (
                          <span className={`flex items-center gap-1 font-medium ${LIVE_TEXT[r.live]}`} data-testid="history-live">
                            <span className={`h-1.5 w-1.5 rounded-full ${LIVE_DOT[r.live]}`} />
                            {LIVE_LABEL[r.live]}
                          </span>
                        )}
                        {r.live !== 'closed' && <span>·</span>}
                        <span>{providerShortName(p, r.providerId)}</span>
                        <span>·</span>
                        <span title={new Date(r.modifiedAt).toLocaleString()}>{timeAgo(r.modifiedAt, now)}</span>
                        {r.sizeBytes > 0 && (
                          <>
                            <span>·</span>
                            <span>{formatSize(r.sizeBytes)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    {!isEditing && (
                      <div
                        className="flex flex-shrink-0 items-start gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {agentChat && (
                          <IconButton label="Read in Agent Chat" onClick={() => void readInChat(r)} data-testid="history-read">
                            <Icon name="chat" />
                          </IconButton>
                        )}
                        <IconButton label="Rename" onClick={() => setEditing({ key: r.key, value: r.name.from === 'none' ? '' : r.name.name })} data-testid="history-rename">
                          <Icon name="edit" />
                        </IconButton>
                        <IconButton label={copied === r.key ? 'Copied' : 'Copy session ID'} onClick={() => copyId(r)}>
                          <Icon name={copied === r.key ? 'check' : 'copy'} />
                        </IconButton>
                      </div>
                    )}
                  </div>
                )
              })}
            </section>
          ))
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-vibe-border px-3 py-1.5 text-[11px] text-vibe-muted">
        <span data-testid="history-counts">
          {openCount > 0 ? `${openCount} open · ` : ''}
          {rows.length - hiddenEmpty} session{rows.length - hiddenEmpty === 1 ? '' : 's'}
        </span>
        {hiddenEmpty > 0 && (
          <button className="underline-offset-2 hover:text-vibe-text hover:underline" onClick={() => setShowEmpty((v) => !v)} data-testid="history-toggle-empty">
            {showEmpty ? `Hide ${hiddenEmpty} empty` : `${hiddenEmpty} empty hidden · show`}
          </button>
        )}
        <span className="flex-1" />
        {semanticSearch && (
          <button
            className="flex items-center gap-1 hover:text-vibe-text"
            onClick={() => {
              void runPluginCommand('semantic-search', 'search').catch((e) => console.error('[semantic-search] search failed:', e))
              done()
            }}
          >
            <Icon name="search" /> Search contents…
          </button>
        )}
      </div>
    </div>
  )
}
