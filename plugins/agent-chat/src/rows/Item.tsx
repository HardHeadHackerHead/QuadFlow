import { memo } from 'react'
import { Markdown } from '@quadflow/ui'
import type { ChatItem } from '../parse'
import { Images } from './Images'
import { Tool } from './Tool'

export const Item = memo(function Item({ item, cwd }: { item: ChatItem; cwd: string }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="qf-ac__row qf-ac__row--user" data-kind="user">
          <div className="qf-ac__bubble">
            {item.text && <div className="qf-ac__usertext">{item.text}</div>}
            {item.images.length > 0 && <Images urls={item.images} />}
          </div>
        </div>
      )
    case 'assistant':
      return (
        <div className="qf-ac__row qf-ac__row--assistant" data-kind="assistant">
          <Markdown className="qf-ac__md">{item.text}</Markdown>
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
        <div className="qf-ac__row qf-ac__row--user" data-kind="command">
          <div className="qf-ac__command">
            <code>
              {item.name}
              {item.args ? ` ${item.args}` : ''}
            </code>
            {item.output && <pre className="qf-ac__commandout">{item.output}</pre>}
          </div>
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
