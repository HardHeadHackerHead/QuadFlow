import { memo, useContext, useState } from 'react'
import { Code } from '../rows/Code'
import { Markdown } from '../rows/Markdown'
import { SubagentThreadsContext, Thread, type SubagentThread } from '../rows/Thread'
import { useAgentNav, useAgentRunsContext, useNow } from '../subagents/context'
import { deriveRuns, formatElapsed, runElapsed, type AgentRun, type AgentRuns } from '../subagents/model'
import { StatusGlyph } from '../subagents/StatusGlyph'
import { ModelBadge } from '../subagents/ModelBadge'
import type { ToolCardProps } from './index'

/**
 * Agent / Task (and Codex `spawn_agent`): a compact live row where the subagent was launched —
 * status, type, description, elapsed time, tool count and, while it runs, what it does now.
 * Clicking it opens the agent's own view (its transcript instead of the timeline); the small
 * disclosure shows the prompt and the final report in place. A background agent's row stays live
 * until its completion arrives, and then shows that report.
 */
export const AgentCard = memo(function AgentCard({ item, cwd }: ToolCardProps) {
  const run = useRun(item)
  return (
    <div className="qf-ac__agentcard" data-kind="agent">
      <AgentRow run={run} cwd={cwd} />
    </div>
  )
})

/** The run of an Agent tool item: from the session's runs, else derived from the item alone. */
export function useRun(item: ToolCardProps['item']): AgentRun {
  return useRuns([item])[0]
}

/**
 * The runs of Agent tool items. Outside a chat that derives them (session browser, threads), they
 * are derived from the items and their threads here — a few items, cheap.
 */
export function useRuns(items: readonly ToolCardProps['item'][]): AgentRun[] {
  const runs = useAgentRunsContext()
  const threads = useContext(SubagentThreadsContext)
  const missing = runs ? items.filter((it) => !runs.byKey.has(it.toolUseId)) : items
  let derived: AgentRuns | null = null
  if (missing.length) {
    const m = new Map<string, SubagentThread>()
    for (const it of missing) {
      const th = threads?.(it.toolUseId)
      if (th) m.set(it.toolUseId, th)
    }
    derived = deriveRuns(missing, m)
  }
  return items.map((it) => runs?.byKey.get(it.toolUseId) ?? derived!.byKey.get(it.toolUseId)!)
}

export const AgentRow = memo(function AgentRow({ run, cwd, nested }: { run: AgentRun; cwd: string; nested?: boolean }) {
  const nav = useAgentNav()
  const session = useAgentRunsContext()?.sessionModel
  const [details, setDetails] = useState(false)
  const now = useNow(run.status === 'running')
  const elapsed = formatElapsed(runElapsed(run, now))
  const running = run.status === 'running'
  const tools = run.toolCount
  const canOpen = !!nav && !run.codex
  // Without navigation (session browser), the row expands to the thread in place.
  const open = () => (canOpen ? nav!.open(run.key) : setDetails(!details))
  const title = [run.agentType, run.description, run.name ? `@${run.name}` : ''].filter(Boolean).join(' · ')
  return (
    <div className={`qf-ac__agent qf-ac__agent--${run.status}${nested ? ' qf-ac__agent--nested' : ''}`} data-status={run.status}>
      <div
        className="qf-ac__agentrow"
        role="button"
        tabIndex={0}
        title={canOpen ? `Open ${title}` : title}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            open()
          }
        }}
      >
        <StatusGlyph status={run.status} background={run.background} />
        <span className="qf-ac__agenttype">{run.agentType}</span>
        <span className="qf-ac__agentdesc">{run.description || run.name || 'Subagent'}</span>
        <ModelBadge model={run.model} session={session} />
        {run.background && <span className="qf-ac__agentbg" title="Runs in the background">bg</span>}
        <span className="qf-ac__agentmeta">
          {elapsed && <span className="qf-ac__agenttime">{elapsed}</span>}
          {tools > 0 && <span>{tools} {tools === 1 ? 'tool' : 'tools'}</span>}
        </span>
        {(run.prompt || run.report || run.error || run.thread) && (
          <button
            className={`qf-ac__agentmore${details ? ' qf-ac__agentmore--open' : ''}`}
            title={details ? 'Hide details' : 'Prompt and report'}
            aria-expanded={details}
            onClick={(e) => {
              e.stopPropagation()
              setDetails(!details)
            }}
          >
            <span className="qf-ac__dchev" aria-hidden />
          </button>
        )}
        {canOpen && (
          <span className="qf-ac__agentgo" aria-hidden>
            ›
          </span>
        )}
      </div>
      {running && run.lastTool && !details && (
        <div className="qf-ac__agentnow" title={run.lastTool}>
          {run.lastTool}
        </div>
      )}
      {!running && !details && run.report && <div className="qf-ac__agentpeek">{firstLine(run.report)}</div>}
      {details && <AgentDetails run={run} cwd={cwd} inlineThread={!canOpen} />}
    </div>
  )
})

function firstLine(text: string): string {
  const l = text.split('\n').find((x) => x.trim() && !/^```/.test(x.trim())) ?? ''
  return l
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\*\*|__|`/g, '')
    .slice(0, 220)
}

function AgentDetails({ run, cwd, inlineThread }: { run: AgentRun; cwd: string; inlineThread: boolean }) {
  const [showPrompt, setShowPrompt] = useState(false)
  return (
    <div className="qf-ac__agentdetail">
      {run.prompt && (
        <div>
          <button className="qf-ac__more" onClick={() => setShowPrompt(!showPrompt)}>
            {showPrompt ? 'Hide prompt' : 'Show prompt'}
          </button>
          {showPrompt && <Code code={run.prompt} language="markdown" label="prompt" maxLines={30} />}
        </div>
      )}
      {inlineThread && run.thread && <Thread thread={run.thread} cwd={cwd} />}
      {run.error ? (
        <Code code={run.error} label={run.status === 'stopped' ? 'stopped' : 'error'} tone="error" maxLines={20} />
      ) : run.report ? (
        <div className="qf-ac__report">
          <div className="qf-ac__reporthead">Report</div>
          <Markdown text={run.report} />
        </div>
      ) : (
        <p className="qf-ac__status">{run.status === 'running' ? (run.background ? 'Working in the background…' : 'Working…') : 'No report.'}</p>
      )}
    </div>
  )
}
