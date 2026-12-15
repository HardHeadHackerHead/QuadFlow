import { memo, useState } from 'react'
import { Markdown } from '../rows/Markdown'
import { planDecision } from '../rows/toolData'
import type { ToolCardProps } from './index'

const LABEL = { pending: 'Awaiting approval', approved: 'Approved', rejected: 'Not approved' } as const

/** ExitPlanMode: the proposed plan (Markdown) with the user's decision. */
export const PlanCard = memo(function PlanCard({ item }: ToolCardProps) {
  const [open, setOpen] = useState(true)
  const plan = typeof item.input.plan === 'string' ? item.input.plan : ''
  const decision = planDecision(item.result)
  return (
    <div className={`qf-ac__card qf-ac__card--plan qf-ac__card--${decision}`} data-kind="tool" data-tool={item.name}>
      <button className="qf-ac__cardhead qf-ac__cardhead--button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="qf-ac__cardtitle">Plan</span>
        <span className={`qf-ac__badge qf-ac__badge--${decision}`}>{LABEL[decision]}</span>
        <span className="qf-ac__chev" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <div className="qf-ac__cardbody">{plan ? <Markdown text={plan} /> : <p className="qf-ac__status">No plan text.</p>}</div>}
      {decision === 'rejected' && item.result?.text && <p className="qf-ac__cardnote">{firstLine(item.result.text)}</p>}
      {decision === 'pending' && <p className="qf-ac__cardnote">Approve or give feedback in the card above the message box, or in the terminal.</p>}
    </div>
  )
})

function firstLine(s: string): string {
  const l = s.trim().split('\n')[0]
  return l.length > 240 ? `${l.slice(0, 240)}…` : l
}
