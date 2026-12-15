/** Messages waiting in the agent's input queue (typed while it works), above the composer. */
import type { Transcript } from '../transcript'

export function QueuedBar({ transcript }: { transcript: Transcript }) {
  const q = transcript.queued
  if (!q || q.length === 0) return null
  return (
    <div className="qf-ac__queued" data-testid="agent-chat-queued">
      {q.map((m, i) => (
        <div key={i} className="qf-ac__queueditem">
          <span className="qf-ac__queuedlabel">Queued</span>
          <span className="qf-ac__queuedtext" title={m.text}>
            {m.text}
          </span>
        </div>
      ))}
    </div>
  )
}
