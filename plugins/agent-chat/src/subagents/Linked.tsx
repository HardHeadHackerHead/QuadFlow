/**
 * Transcript items that report on a subagent run later — a background agent's
 * `<task-notification>` and its hand-back message (the report) — linked back to the run
 * (`model.ts` `linked`). Instead of an unrelated "Background task" row far below the launch:
 *
 * - the hand-back: "✓ Explore finished · <description> · 2m 10s · Report ▸ · Open" — the report
 *   expands in place, Open shows the agent;
 * - the notification: the same one-liner when there is no hand-back, else nothing (one row per
 *   completion).
 *
 * Anything not linked renders as before (`fallback`).
 */
import { memo, useState, type ReactNode } from 'react'
import type { ChatItem } from '../parse'
import { Markdown } from '../rows/Markdown'
import { useAgentNav, useAgentRunsContext } from './context'
import { formatElapsed, handbackReport, notificationStatus, runElapsed, type AgentRun } from './model'
import { StatusGlyph } from './StatusGlyph'

type Of<K extends ChatItem['kind']> = Extract<ChatItem, { kind: K }>

const VERB = { running: 'still working', done: 'finished', error: 'failed', stopped: 'was stopped' } as const

export const LinkedNotice = memo(function LinkedNotice({ item, fallback }: { item: Of<'task'> | Of<'peer'>; fallback: ReactNode }) {
  const runs = useAgentRunsContext()
  const key = runs?.linked.get(item.id)
  const run = key ? runs?.byKey.get(key) : undefined
  if (!run) return <>{fallback}</>
  if (item.kind === 'task') {
    if (run.handbackId && run.handbackId !== item.id) return null
    return <Done run={run} status={notificationStatus(item.status)} report={null} />
  }
  return <Done run={run} status={run.status === 'running' ? 'done' : run.status} report={handbackReport(item)} />
})

function Done({ run, status, report }: { run: AgentRun; status: AgentRun['status']; report: string | null }) {
  const nav = useAgentNav()
  const [open, setOpen] = useState(false)
  const elapsed = formatElapsed(runElapsed(run, Date.now()))
  const tools = run.usage?.toolUses ?? run.toolCount
  return (
    <div className={`qf-ac__agentdone qf-ac__agentdone--${status}`} data-kind="agent-done">
      <div className="qf-ac__agentdonehead">
        <StatusGlyph status={status} />
        <span className="qf-ac__agentdonetitle">
          <span className="qf-ac__agenttype">{run.agentType}</span>
          {VERB[status]}
        </span>
        <span className="qf-ac__agentdonedesc" title={run.description}>
          {run.description}
        </span>
        <span className="qf-ac__agentmeta">
          {elapsed && <span className="qf-ac__agenttime">{elapsed}</span>}
          {tools > 0 && <span>{tools} tool uses</span>}
        </span>
        {report && (
          <button className="qf-ac__linkbtn" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide report' : 'Report'}
          </button>
        )}
        {nav && !run.codex && (
          <button className="qf-ac__linkbtn" onClick={() => nav.open(run.key)} title="Open this agent">
            Open ›
          </button>
        )}
      </div>
      {open && report && (
        <div className="qf-ac__agentdonebody">
          <Markdown text={report} />
        </div>
      )}
    </div>
  )
}
