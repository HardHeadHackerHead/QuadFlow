/**
 * The agents strip for the composer's dock: what runs on the session's behalf right now — running
 * subagents (nested ones indented) and background commands — as pills with live elapsed times.
 * A pill opens that agent; the label opens a list of everything this session started. On the
 * right: **Background** (Ctrl+B: send the running foreground agent / command to the background)
 * and **Stop all** (Ctrl+X Ctrl+K twice: stop every background agent), as Claude Code binds them.
 * Hidden while nothing runs.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../transcript'
import type { SubagentThreadData } from '../providers/types'
import { useAgentNav, useAgentRunsContext, useNow } from './context'
import { deriveRuns, formatElapsed, runElapsed, type AgentRun, type AgentRuns, type ShellTask } from './model'
import { StatusGlyph } from './StatusGlyph'
import { ModelBadge } from './ModelBadge'
import { panelTarget, usePanel } from './usePanel'

/** Pills shown before "+N". */
const MAX_PILLS = 3
/** Finished runs listed in the popover. */
const MAX_LISTED = 16

export interface AgentsStripProps {
  ctx: PluginContext
  terminalId: string
  transcript: Transcript
  /** Subagent threads by the parent's tool call id (`FollowState.threads`). */
  threads: ReadonlyMap<string, SubagentThreadData>
}

export function AgentsStrip({ ctx, terminalId, transcript, threads }: AgentsStripProps) {
  const shared = useAgentRunsContext()
  const rev = transcript.rev
  const own = useMemo(() => (shared ? null : deriveRuns(transcript.items, threads, transcript.meta)), [shared, transcript, rev, threads])
  const runs = (shared ?? own)!
  const nav = useAgentNav()
  const panel = usePanel(ctx, terminalId)
  const [listOpen, setListOpen] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [stopArmed, setStopArmed] = useState(false)

  const all = runs.order.map((k) => runs.byKey.get(k)!).filter(Boolean)
  const running = all.filter((r) => r.status === 'running')
  const shells = runs.shells.filter((s) => s.status === 'running')
  const pending = transcript.meta?.pendingBackgroundAgents ?? 0
  const active = running.length > 0 || shells.length > 0
  const now = useNow(active)

  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(t)
  }, [note])
  useEffect(() => {
    if (!stopArmed) return
    const t = setTimeout(() => setStopArmed(false), 3000)
    return () => clearTimeout(t)
  }, [stopArmed])
  useEffect(() => {
    if (!active) setListOpen(false)
  }, [active])

  if (!active) return null
  const bgRunning = running.some((r) => r.background) || pending > 0
  const pills: (AgentRun | ShellTask)[] = [...running, ...shells]
  const shown = pills.slice(0, MAX_PILLS)
  const more = pills.length - shown.length

  const doBackground = async () => {
    try {
      await panel.background()
      setNote('Sent Ctrl+B: the running task moves to the background.')
    } catch (e) {
      setNote(errText(e))
    }
  }
  const doStopAll = async () => {
    if (!stopArmed) {
      setStopArmed(true)
      return
    }
    setStopArmed(false)
    try {
      await panel.stopAll()
      setNote('Stopping all background agents…')
    } catch (e) {
      setNote(errText(e))
    }
  }

  return (
    <div className="qf-ac__strip" data-testid="agent-chat-strip">
      <button className={`qf-ac__striplabel${listOpen ? ' qf-ac__striplabel--open' : ''}`} onClick={() => setListOpen(!listOpen)} aria-expanded={listOpen} title="Everything running for this session">
        <StatusGlyph status="running" />
        <span>{label(running.length, shells.length)}</span>
        <span className={`qf-ac__dchev${listOpen ? ' qf-ac__dchev--open' : ''}`} aria-hidden />
      </button>
      <div className="qf-ac__strippills">
        {shown.map((x) =>
          'agentType' in x ? (
            <button
              key={x.key}
              className="qf-ac__strippill"
              style={{ marginLeft: x.depth > 1 ? (x.depth - 1) * 6 : undefined }}
              onClick={() => (nav && !x.codex ? nav.open(x.key) : setListOpen(true))}
              title={`${x.agentType}${x.description ? `: ${x.description}` : ''}${x.model ? `\nModel: ${x.model}` : ''}${x.lastTool ? `\n${x.lastTool}` : ''}`}
            >
              {x.depth > 1 && <span className="qf-ac__stripnest" aria-hidden>↳</span>}
              <ModelBadge model={x.model} session={runs.sessionModel} dot />
              <span className="qf-ac__strippilltype">{x.name ? `@${x.name}` : x.agentType}</span>
              <span className="qf-ac__agenttime">{formatElapsed(runElapsed(x, now))}</span>
            </button>
          ) : (
            <span key={x.key} className="qf-ac__strippill qf-ac__strippill--shell" title={x.command}>
              <span className="qf-ac__stripshell" aria-hidden>
                $
              </span>
              <span className="qf-ac__strippilltype">{x.label}</span>
              <span className="qf-ac__agenttime">{formatElapsed(runElapsed(x, now))}</span>
            </span>
          ),
        )}
        {more > 0 && (
          <button className="qf-ac__strippill qf-ac__strippill--more" onClick={() => setListOpen(true)}>
            +{more}
          </button>
        )}
      </div>
      <div className="qf-ac__stripactions">
        {note && <span className="qf-ac__stripnote">{note}</span>}
        {panel.ready && runs.foreground && (
          <button className="qf-ac__stripbtn" onClick={() => void doBackground()} title="Send the running agent or command to the background (Ctrl+B)">
            Background
          </button>
        )}
        {panel.ready && bgRunning && (
          <button className={`qf-ac__stripbtn qf-ac__stripbtn--danger${stopArmed ? ' qf-ac__stripbtn--armed' : ''}`} onClick={() => void doStopAll()} title="Stop all background agents (Ctrl+X Ctrl+K)">
            {stopArmed ? 'Click to confirm' : 'Stop all'}
          </button>
        )}
      </div>
      {listOpen && <RunList runs={runs} all={all} now={now} panel={panel} onClose={() => setListOpen(false)} onNote={setNote} />}
    </div>
  )
}

function label(agents: number, shells: number): string {
  const parts: string[] = []
  if (agents) parts.push(`${agents} ${agents === 1 ? 'agent' : 'agents'}`)
  if (shells) parts.push(`${shells} ${shells === 1 ? 'cmd' : 'cmds'}`)
  return parts.join(' · ')
}

/** The popover: every run of the session (running first), indented by nesting, and background commands. */
function RunList(p: { runs: AgentRuns; all: AgentRun[]; now: number; panel: ReturnType<typeof usePanel>; onClose: () => void; onNote: (s: string) => void }) {
  const { runs, all, now, panel } = p
  const nav = useAgentNav()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = ref.current
      if (el && !el.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.qf-ac__striplabel')) p.onClose()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [p])
  const running = all.filter((r) => r.status === 'running')
  const done = all.filter((r) => r.status !== 'running').slice(-MAX_LISTED).reverse()
  const stop = async (r: AgentRun) => {
    const res = await panel.stop(panelTarget(r, runs)).catch((e: unknown) => ({ ok: false as const, reason: errText(e) }))
    p.onNote(res.ok ? `Stopping ${r.name ? `@${r.name}` : r.agentType}…` : res.reason)
  }
  const row = (r: AgentRun) => (
    <div key={r.key} className="qf-ac__runrow" style={{ paddingLeft: 8 + (r.depth - 1) * 14 }}>
      <StatusGlyph status={r.status} background={r.background} />
      <button className="qf-ac__runopen" disabled={!nav || r.codex} onClick={() => (nav?.open(r.key), p.onClose())} title={r.lastTool ?? r.description}>
        <span className="qf-ac__agenttype">{r.agentType}</span>
        <span className="qf-ac__rundesc">{r.description || r.name}</span>
      </button>
      <ModelBadge model={r.model} session={runs.sessionModel} />
      <span className="qf-ac__agenttime">{formatElapsed(runElapsed(r, now))}</span>
      {r.status === 'running' && panel.ready && !r.codex && (
        <button className="qf-ac__runstop" onClick={() => void stop(r)} title="Stop this agent (x in the terminal's agent panel)">
          Stop
        </button>
      )}
    </div>
  )
  return (
    <div className="qf-ac__runlist" ref={ref} role="dialog" aria-label="Agents and background tasks">
      {running.length > 0 && <div className="qf-ac__runhead">Running</div>}
      {running.map(row)}
      {runs.shells.length > 0 && <div className="qf-ac__runhead">Background commands</div>}
      {runs.shells
        .slice(-MAX_LISTED)
        .reverse()
        .map((s) => (
          <div key={s.key} className="qf-ac__runrow">
            <StatusGlyph status={s.status} background />
            <span className="qf-ac__runopen qf-ac__runopen--static" title={s.command}>
              <span className="qf-ac__rundesc">{s.label}</span>
            </span>
            <span className="qf-ac__agenttime">{formatElapsed(runElapsed(s, now))}</span>
          </div>
        ))}
      {done.length > 0 && <div className="qf-ac__runhead">Earlier in this session</div>}
      {done.map(row)}
    </div>
  )
}

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e))
