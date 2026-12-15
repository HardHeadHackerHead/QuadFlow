import { memo, useReducer } from 'react'
import type { ChatItem } from '../parse'
import { CopyButton } from './CopyButton'
import { Images } from './Images'
import { Markdown } from './Markdown'
import { MemoryNote, Notice, PeerMessage, ShellRun, TaskEvent } from './Special'
import { Tool } from './Tool'
import { relativeTime } from './toolData'
import { useChatSettings } from '../settings/useChatLook'
import { LinkedNotice } from '../subagents/Linked'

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
  const { thinking } = useChatSettings()
  switch (item.kind) {
    case 'user':
      return (
        <div className="qf-ac__row qf-ac__row--user" data-kind="user" onMouseEnter={refresh}>
          {item.queued && <div className="qf-ac__queuedtag">Sent while Claude was working</div>}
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
      if (thinking === 'hidden') return null
      return (
        <details className="qf-ac__thinking" data-kind="thinking" open={thinking === 'expanded' || undefined}>
          <summary>
            <span className="qf-ac__dchev" aria-hidden />
            Thinking
          </summary>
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
      return <Notice item={item} />
    case 'task':
      return <LinkedNotice item={item} fallback={<TaskEvent item={item} />} />
    case 'peer':
      return <LinkedNotice item={item} fallback={<PeerMessage item={item} />} />
    case 'shell':
      return (
        <div className="qf-ac__row qf-ac__row--shell" onMouseEnter={refresh}>
          <ShellRun item={item} />
          <Meta at={item.at} copy={item.command || undefined} />
        </div>
      )
    case 'memory':
      return <MemoryNote item={item} />
    case 'tool':
      return <Tool item={item} cwd={cwd} />
  }
})
