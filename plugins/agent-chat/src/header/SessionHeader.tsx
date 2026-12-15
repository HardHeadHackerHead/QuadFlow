/**
 * Slim bar at the top of the chat: session title, model and context use, from the transcript's
 * `meta` (filled by the provider parser). Renders nothing until something is known.
 */
import { memo } from 'react'
import type { TranscriptMeta } from '../transcript'
import { formatContext, shortModel } from '../rows/specialFormat'

export const SessionHeader = memo(function SessionHeader({ meta }: { meta: TranscriptMeta | undefined }) {
  if (!meta || (!meta.title && !meta.model && !meta.contextTokens)) return null
  const ctx = formatContext(meta.contextTokens, meta.contextWindow)
  const pct = meta.contextTokens && meta.contextWindow ? Math.min(100, Math.round((meta.contextTokens / meta.contextWindow) * 100)) : null
  return (
    <div className="qf-ac__header" data-testid="agent-chat-header">
      <span className="qf-ac__htitle" title={meta.title}>
        {meta.title || 'Untitled session'}
      </span>
      {meta.model && (
        <span className="qf-ac__hchip" title={meta.model}>
          {shortModel(meta.model)}
        </span>
      )}
      {ctx && (
        <span
          className="qf-ac__hchip qf-ac__hctx"
          title={`Context: ${meta.contextTokens!.toLocaleString()} tokens${meta.contextWindow ? ` of ${meta.contextWindow.toLocaleString()}` : ''} (latest request)`}
        >
          {pct !== null && (
            <span className="qf-ac__hbar" aria-hidden>
              <span style={{ width: `${pct}%` }} />
            </span>
          )}
          {ctx}
        </span>
      )}
    </div>
  )
})
