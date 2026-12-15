/**
 * Dock row: one line about the agent — working (elapsed, "Esc to stop"; Stop itself is the
 * composer's send button) — plus notices from the composer (a queue edit
 * that could not complete, a write that failed). Nothing while idle without notices or once the terminal exited (the composer says so), and nothing
 * while an approval is on screen (its own row says it).
 */
import { formatElapsed, type Activity, type Spinner } from '../interaction/activity'
import { IconX } from '../composer/icons'

export interface DockNotice {
  id: number
  text: string
  tone: 'info' | 'error'
  /** A button that resolves the notice (e.g. "Put back"). */
  action?: { label: string; run: () => void }
}

export interface StatusRowProps {
  agent: string
  activity: Activity
  now: number
  exited: boolean
  stopping: boolean
  /** An approval prompt is shown in its own row. */
  awaitingApproval: boolean
  notices: readonly DockNotice[]
  onDismiss: (id: number) => void
  /** Claude Code's spinner word and token count, read from its screen (null: none shown). */
  spinner?: Spinner | null
}

export function StatusRow(p: StatusRowProps) {
  const working = p.activity.working && !p.awaitingApproval && !p.exited
  if (!working && p.notices.length === 0) return null
  return (
    <div className="qf-ac__dockrow qf-ac__dstatus" role="status" data-testid={working ? 'agent-chat-working' : 'agent-chat-notices'}>
      {working && (
        <div className="qf-ac__dsline">
          <span className="qf-ac__pulse" aria-hidden />
          <span className="qf-ac__dstext">
            {p.stopping ? 'Stopping…' : p.spinner ? <span title={`${p.agent} is working`}>{p.spinner.verb}</span> : `${p.agent} is working`}
            {p.activity.since !== null && !p.stopping && <span className="qf-ac__elapsed"> · {formatElapsed(p.now - p.activity.since)}</span>}
            {p.spinner?.tokens && !p.stopping && <span className="qf-ac__elapsed"> · {p.spinner.tokens}</span>}
          </span>
          <span className="qf-ac__dshint">
            <kbd>Esc</kbd> to stop
          </span>
        </div>
      )}
      {p.notices.map((n) => (
        <div key={n.id} className={`qf-ac__dsline qf-ac__docknote${n.tone === 'error' ? ' qf-ac__docknote--error' : ''}`}>
          <span className="qf-ac__dstext">{n.text}</span>
          {n.action && (
            <button className="qf-ac__dockbtn" onClick={n.action.run}>
              {n.action.label}
            </button>
          )}
          <button className="qf-ac__iconbtn" onClick={() => p.onDismiss(n.id)} aria-label="Dismiss" title="Dismiss">
            <IconX />
          </button>
        </div>
      ))}
    </div>
  )
}
