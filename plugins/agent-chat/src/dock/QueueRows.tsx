/**
 * Dock row: the messages waiting in the agent's input queue (typed while it works), as compact
 * dashed bubbles — at most three, then "+N more". Send now (Ctrl+Enter), and per message Edit /
 * Remove on hover (Claude Code: through `useQueueEditor`, which takes the whole queue back the way
 * Up does in the CLI). A message just sent from the composer shows as "Queuing…" until the
 * transcript lists it.
 */
import { IconPencil, IconSendNow, IconX } from '../composer/icons'

const MAX_SHOWN = 3

export interface QueueRowsProps {
  items: readonly { text: string }[]
  /** Sent from the composer while working, not in the transcript's queue yet. */
  optimistic?: string | null
  /** Edit / Remove / Send now possible (Claude Code with a followed terminal). */
  editable: boolean
  /** A queue edit is running: buttons are disabled. */
  busy: boolean
  onEdit: () => void
  onRemove: (index: number) => void
  onSendNow: () => void
}

export function QueueRows(p: QueueRowsProps) {
  const items = p.items
  if (items.length === 0 && !p.optimistic) return null
  const shown = items.slice(0, MAX_SHOWN)
  const more = items.length - shown.length
  return (
    <div className="qf-ac__dockrow qf-ac__dq" data-testid="agent-chat-queued">
      <div className="qf-ac__dqhead">
        <span className="qf-ac__dqtitle">Queued{items.length > 1 ? ` · ${items.length}` : ''}</span>
        <span className="qf-ac__dqhint">read at the agent's next step</span>
        {p.editable && items.length > 0 && (
          <button className="qf-ac__dockbtn" onClick={p.onSendNow} disabled={p.busy} title="Send the queued messages now (Ctrl+Enter)" data-testid="agent-chat-sendnow">
            <IconSendNow />
            Send now
          </button>
        )}
      </div>
      {shown.map((m, i) => (
        <div key={i} className="qf-ac__dqitem">
          <span className="qf-ac__dqtext" title={m.text}>
            {m.text}
          </span>
          {p.editable && (
            <span className="qf-ac__dqactions">
              <button className="qf-ac__iconbtn" onClick={p.onEdit} disabled={p.busy} title="Edit the queued messages (↑ in an empty composer)" aria-label="Edit queued messages">
                <IconPencil />
              </button>
              <button className="qf-ac__iconbtn" onClick={() => p.onRemove(i)} disabled={p.busy} title="Remove from the queue" aria-label="Remove from the queue">
                <IconX />
              </button>
            </span>
          )}
        </div>
      ))}
      {more > 0 && <div className="qf-ac__dqmore">+{more} more</div>}
      {p.optimistic && (
        <div className="qf-ac__dqitem qf-ac__dqitem--pending">
          <span className="qf-ac__dqtext">{p.optimistic}</span>
          <span className="qf-ac__dqtag">Queuing…</span>
        </div>
      )}
    </div>
  )
}
