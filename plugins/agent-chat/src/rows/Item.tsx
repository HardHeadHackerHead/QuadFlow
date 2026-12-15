import { memo, useReducer } from 'react'
import type { ChatItem } from '../parse'
import { CopyButton } from './CopyButton'
import { Images } from './Images'
import { Markdown } from './Markdown'
import { Tool } from './Tool'
import { relativeTime } from './toolData'

/** Hover line of a message: relative time (refreshed on hover) and copy. */
function Meta({ at, copy }: { at: string | null; copy?: string }) {
  const rel = relativeTime(at)
  const abs = at ? new Date(at).toLocaleString() : ''
  if (!rel && !copy) return null
  return (
    <div className="qf-ac__meta">
      {rel && (
        <time dateTime={at ?? undefined} title={abs}>
          {rel}
        </time>
      )}
      {copy && <CopyButton text={copy} />}
    </div>
  )
}

export const Item = memo(function Item({ item, cwd }: { item: ChatItem; cwd: string }) {
  // Re-render on hover so the relative time is current (rows are memoized and otherwise static).
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  switch (item.kind) {
    case 'user':
      return (
        <div className="qf-ac__row qf-ac__row--user" data-kind="user" onMouseEnter={refresh}>
          <div className="qf-ac__bubble">
            {item.text && <div className="qf-ac__usertext">{item.text}</div>}
            {item.images.length > 0 && <Images urls={item.images} />}
          </div>
          <Meta at={item.at} copy={item.text || undefined} />
        </div>
      )
    case 'assistant':
      return (
        <div className="qf-ac__row qf-ac__row--assistant" data-kind="assistant" onMouseEnter={refresh}>
          <Markdown text={item.text} />
          <Meta at={item.at} copy={item.text} />
        </div>
      )
    case 'thinking':
      return (
        <details className="qf-ac__thinking" data-kind="thinking">
          <summary>Thinking</summary>
          <div className="qf-ac__thinkingtext">{item.text}</div>
        </details>
      )
    case 'command':
      return (
        <div className="qf-ac__row qf-ac__row--user" data-kind="command" onMouseEnter={refresh}>
          <div className="qf-ac__command">
            <code>
              {item.name}
              {item.args ? ` ${item.args}` : ''}
            </code>
            {item.output && <pre className="qf-ac__commandout">{item.output}</pre>}
          </div>
          <Meta at={item.at} />
        </div>
      )
    case 'notice':
      return (
        <div className={`qf-ac__notice qf-ac__notice--${item.tone}`} data-kind="notice">
          {item.text}
        </div>
      )
    case 'tool':
      return <Tool item={item} cwd={cwd} />
  }
})
