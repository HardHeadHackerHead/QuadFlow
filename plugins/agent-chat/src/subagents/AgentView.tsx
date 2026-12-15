/**
 * One subagent, drilled into: its transcript replaces the timeline (the same rows and cards), with
 * a breadcrumb back to the main session (nested agents add segments) and, instead of the composer,
 * the agent bar (`AgentBar.tsx`). The main timeline stays mounted underneath, so going back keeps
 * its scroll position.
 */
import { useEffect, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { ChatList, scrollToBottom } from '../rows/ChatList'
import { Markdown } from '../rows/Markdown'
import { PathContext, usePathEnv } from '../paths/context'
import { modelInfo } from '../rows/specialFormat'
import { useNow, type AgentNav } from './context'
import { formatElapsed, runElapsed, type AgentRun, type AgentRuns } from './model'
import { StatusGlyph } from './StatusGlyph'

const STATUS_TEXT = { running: 'Running', done: 'Finished', error: 'Failed', stopped: 'Stopped' } as const

export function AgentView(p: { ctx: PluginContext; runs: AgentRuns; nav: AgentNav; cwd: string; providerId: string; sessionId: string }) {
  const { runs, nav, cwd } = p
  const paths = usePathEnv(p.ctx, cwd, { providerId: p.providerId, sessionId: p.sessionId })
  const key = nav.stack[nav.stack.length - 1]
  const run = runs.byKey.get(key)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const now = useNow(run?.status === 'running')
  // A new agent: start at its latest message.
  useEffect(() => {
    stick.current = true
    setAtBottom(true)
    requestAnimationFrame(() => scrollToBottom(scroller.current, stick))
  }, [key])
  // Focus the view so Esc reaches it.
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus({ preventScroll: true }), [key])

  const crumbs = nav.stack.map((k) => runs.byKey.get(k)).filter((r): r is AgentRun => !!r)
  return (
    <div className="qf-ac__agentview" ref={root} tabIndex={-1} data-testid="agent-chat-agentview">
      <nav className="qf-ac__crumbs" aria-label="Agent path">
        <button className="qf-ac__crumbback" onClick={() => nav.to(0)} title="Back to the main session (Esc)">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button className="qf-ac__crumb" onClick={() => nav.to(0)}>
          Main session
        </button>
        {crumbs.map((r, i) => (
          <span key={r.key} className="qf-ac__crumbseg">
            <span className="qf-ac__crumbsep" aria-hidden>
              ›
            </span>
            <button className={`qf-ac__crumb${i === crumbs.length - 1 ? ' qf-ac__crumb--current' : ''}`} onClick={() => nav.to(i + 1)} title={r.description}>
              <span className="qf-ac__crumbtype">{r.agentType}</span>
              {r.description && <span className="qf-ac__crumbdesc">{r.description}</span>}
            </button>
          </span>
        ))}
      </nav>
      {run && (
        <div className="qf-ac__agentfacts">
          <StatusGlyph status={run.status} background={run.background} />
          <span className={`qf-ac__agentstate qf-ac__agentstate--${run.status}`}>{STATUS_TEXT[run.status]}</span>
          {run.background && <span className="qf-ac__agentbg">background</span>}
          {run.name && <span className="qf-ac__agentname">@{run.name}</span>}
          <span className="qf-ac__agentmeta">
            {formatElapsed(runElapsed(run, now)) && <span className="qf-ac__agenttime">{formatElapsed(runElapsed(run, now))}</span>}
            {run.toolCount > 0 && <span>{run.toolCount} tools</span>}
            {run.usage?.tokens !== undefined && <span>{Math.round(run.usage.tokens / 100) / 10}k tokens</span>}
            {run.model && <span title={run.model}>{modelInfo(run.model).label}</span>}
          </span>
        </div>
      )}
      <div className="qf-ac__scrollwrap">
        <div className="qf-ac__scroll" ref={scroller}>
          {!run ? (
            <p className="qf-ac__status">This agent is no longer in the session view.</p>
          ) : run.codex ? (
            <p className="qf-ac__status">Codex does not keep this agent&rsquo;s transcript in the session. Its task: {run.prompt || run.description}</p>
          ) : !run.thread ? (
            <p className="qf-ac__status">{run.status === 'running' ? 'Waiting for the agent’s transcript…' : 'No transcript was found for this agent.'}</p>
          ) : run.thread.items.length === 0 ? (
            <p className="qf-ac__status">{run.status === 'running' ? 'Starting…' : 'No messages.'}</p>
          ) : (
            <PathContext.Provider value={paths}>
              <ChatList key={key} items={run.thread.items} cwd={cwd} scroller={scroller} stick={stick} onStickChange={setAtBottom} />
            </PathContext.Provider>
          )}
          {run && run.status !== 'running' && run.report && !lastIsReport(run) && (
            <div className="qf-ac__report qf-ac__report--final">
              <div className="qf-ac__reporthead">Report</div>
              <Markdown text={run.report} />
            </div>
          )}
        </div>
        {!atBottom && (
          <button className="qf-ac__jump" onClick={() => (scrollToBottom(scroller.current, stick), setAtBottom(true))} title="Jump to latest">
            Jump to latest
          </button>
        )}
      </div>
    </div>
  )
}

/** The thread already ends with the report (its last assistant message). */
function lastIsReport(run: AgentRun): boolean {
  const items = run.thread?.items ?? []
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'assistant') return !!run.report && it.text.trim().slice(0, 60) === run.report.trim().slice(0, 60)
  }
  return false
}
