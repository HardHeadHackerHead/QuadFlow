import { memo, useContext, useState } from 'react'
import { Code } from '../rows/Code'
import { Markdown } from '../rows/Markdown'
import { SubagentThreadsContext, Thread } from '../rows/Thread'
import { ToolFrame } from '../rows/Tool'
import type { ToolCardProps } from './index'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Agent / Task: a subagent run. Header: type and description. Body: the prompt (collapsed), the
 * subagent's own transcript when the session provides it (`SubagentThreadsContext`), and its
 * final report.
 */
export const AgentCard = memo(function AgentCard({ item, cwd }: ToolCardProps) {
  const threads = useContext(SubagentThreadsContext)
  const thread = threads?.(item.toolUseId) ?? null
  const [open, setOpen] = useState(false)
  const [showPrompt, setShowPrompt] = useState(false)
  const type = str(item.input.subagent_type)
  const description = str(item.input.description)
  const prompt = str(item.input.prompt)
  const r = item.result
  const steps = thread?.items.filter((x) => x.kind === 'tool').length ?? 0
  return (
    <ToolFrame
      item={item}
      className="qf-ac__tool--agent"
      summary={
        <>
          {type && <span className="qf-ac__agenttype">{type}</span>}
          {description}
        </>
      }
      title={description}
      extra={thread && steps > 0 ? <span className="qf-ac__workmeta">{steps} steps</span> : null}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <div className="qf-ac__toolbody">
        {prompt && (
          <div>
            <button className="qf-ac__more" onClick={() => setShowPrompt(!showPrompt)}>
              {showPrompt ? 'Hide prompt' : 'Show prompt'}
            </button>
            {showPrompt && <Code code={prompt} language="markdown" label="prompt" maxLines={30} />}
          </div>
        )}
        {thread && <Thread thread={thread} cwd={cwd} />}
        {r ? (
          r.isError ? (
            <Code code={r.text} label="error" tone="error" maxLines={20} />
          ) : (
            r.text.trim() && (
              <div className="qf-ac__report">
                <div className="qf-ac__reporthead">Report</div>
                <Markdown text={r.text} />
              </div>
            )
          )
        ) : (
          !thread && <p className="qf-ac__status">Running…</p>
        )}
      </div>
    </ToolFrame>
  )
})
