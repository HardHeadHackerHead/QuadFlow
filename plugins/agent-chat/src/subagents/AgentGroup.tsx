/**
 * Agents launched together (consecutive Agent / Task calls of one message, `rows/group.ts`): one
 * card with a summary header — "3 agents · 2 running · 1m 05s" — and a row per agent.
 */
import { memo, useState } from 'react'
import type { ChatItem } from '../parse'
import { AgentRow, useRuns } from '../cards/Agent'
import { useNow } from './context'
import { formatElapsed, groupSummary } from './model'
import { StatusGlyph } from './StatusGlyph'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export const AgentGroup = memo(function AgentGroup({ tools, cwd }: { tools: ToolItem[]; cwd: string }) {
  return <GroupBody tools={tools} cwd={cwd} />
})

function GroupBody({ tools, cwd }: { tools: ToolItem[]; cwd: string }) {
  const runs = useRuns(tools)
  const [collapsed, setCollapsed] = useState(false)
  const anyRunning = runs.some((r) => r.status === 'running')
  const now = useNow(anyRunning)
  const sum = groupSummary(runs, now)
  const failed = runs.some((r) => r.status === 'error' || r.status === 'stopped')
  return (
    <div className="qf-ac__agentgroup" data-kind="agents">
      <button className="qf-ac__agentgrouphead" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
        <StatusGlyph status={anyRunning ? 'running' : failed ? 'error' : 'done'} />
        <span className="qf-ac__agentgrouplabel">{sum.label}</span>
        {sum.elapsedMs !== null && <span className="qf-ac__agenttime">{formatElapsed(sum.elapsedMs)}</span>}
        <span className={`qf-ac__dchev${collapsed ? '' : ' qf-ac__dchev--open'}`} aria-hidden />
      </button>
      {!collapsed && (
        <div className="qf-ac__agentgrouprows">
          {runs.map((r) => (
            <AgentRow key={r.key} run={r} cwd={cwd} />
          ))}
        </div>
      )}
    </div>
  )
}
