/**
 * Rows for messages the user did not type (see `providers/claudeSpecial.ts`): background task
 * notifications, messages from other sessions, `!` shell runs, memory notes and muted system
 * notices. Compact by default; details expand.
 */
import { memo } from 'react'
import type { ChatItem } from '../parse'
import { Code } from './Code'
import { Markdown } from './Markdown'
import { formatCount, formatDuration } from './specialFormat'

type Of<K extends ChatItem['kind']> = Extract<ChatItem, { kind: K }>

/** A system notice; with `detail` it expands to the raw text. */
export const Notice = memo(function Notice({ item }: { item: Of<'notice'> }) {
  const cls = `qf-ac__notice qf-ac__notice--${item.tone}`
  if (!item.detail) {
    return (
      <div className={cls} data-kind="notice">
        {item.text}
      </div>
    )
  }
  return (
    <details className={`${cls} qf-ac__notice--details`} data-kind="notice">
      <summary>{item.text}</summary>
      {item.detailMarkdown ? (
        <div className="qf-ac__noticedetail qf-ac__noticedetail--md">
          <Markdown text={item.detail} />
        </div>
      ) : (
        <pre className="qf-ac__noticedetail">{item.detail}</pre>
      )}
    </details>
  )
})

const STATUS_TONE: Record<string, 'ok' | 'error' | 'running'> = {
  completed: 'ok',
  complete: 'ok',
  done: 'ok',
  success: 'ok',
  succeeded: 'ok',
  failed: 'error',
  error: 'error',
  killed: 'error',
  cancelled: 'error',
  canceled: 'error',
  running: 'running',
  started: 'running',
}

/** "Background task: <summary> — completed", expandable to its result and usage. */
export const TaskEvent = memo(function TaskEvent({ item }: { item: Of<'task'> }) {
  const status = item.status.trim()
  const tone = STATUS_TONE[status.toLowerCase()] ?? 'ok'
  const usage: string[] = []
  if (item.usage?.toolUses !== undefined) usage.push(`${formatCount(item.usage.toolUses)} tool ${item.usage.toolUses === 1 ? 'use' : 'uses'}`)
  if (item.usage?.tokens !== undefined) usage.push(`${formatCount(item.usage.tokens)} tokens`)
  if (item.usage?.durationMs !== undefined) usage.push(formatDuration(item.usage.durationMs))
  const hasBody = !!(item.result || item.note || item.outputFile || usage.length)
  const head = (
    <>
      <span className={`qf-ac__evdot qf-ac__evdot--${tone}`} aria-hidden />
      <span className="qf-ac__evlabel">Background task</span>
      <span className="qf-ac__evtext" title={item.summary}>
        {item.summary || item.taskId || 'finished'}
      </span>
      {status && <span className={`qf-ac__evstatus qf-ac__evstatus--${tone}`}>{status}</span>}
    </>
  )
  if (!hasBody) {
    return (
      <div className="qf-ac__event" data-kind="task">
        <div className="qf-ac__evhead">{head}</div>
      </div>
    )
  }
  return (
    <details className="qf-ac__event" data-kind="task">
      <summary className="qf-ac__evhead">
        {head}
        <span className="qf-ac__dchev" aria-hidden />
      </summary>
      <div className="qf-ac__evbody">
        {item.result && <Markdown text={item.result} />}
        {item.note && <p className="qf-ac__evnote">{item.note}</p>}
        {(usage.length > 0 || item.outputFile) && (
          <div className="qf-ac__evfoot">
            {usage.length > 0 && <span>{usage.join(' · ')}</span>}
            {item.outputFile && (
              <code className="qf-ac__evfile" title={item.outputFile}>
                {item.outputFile}
              </code>
            )}
          </div>
        )}
      </div>
    </details>
  )
})

/** First line of a message, for a collapsed preview. */
function preview(text: string): string {
  const line = text.split('\n').find((l) => l.trim()) ?? ''
  return line.replace(/^[#>*\-\s]+/, '').slice(0, 200)
}

/** A message from another agent session: collapsible card, body as Markdown. */
export const PeerMessage = memo(function PeerMessage({ item }: { item: Of<'peer'> }) {
  return (
    <details className="qf-ac__card qf-ac__peer" data-kind="peer">
      <summary className="qf-ac__cardhead qf-ac__peerhead">
        <span className="qf-ac__peericon" aria-hidden>
          ↘
        </span>
        <span className="qf-ac__cardtitle">Message from {item.from || 'another session'}</span>
        <span className="qf-ac__cardsub">{preview(item.text)}</span>
        <span className="qf-ac__dchev" aria-hidden />
      </summary>
      <div className="qf-ac__cardbody">
        <Markdown text={item.text} />
      </div>
    </details>
  )
})

/** A `!` shell command the user ran, with its output. */
export const ShellRun = memo(function ShellRun({ item }: { item: Of<'shell'> }) {
  const out = item.stdout.replace(/\s+$/, '')
  const err = item.stderr.replace(/\s+$/, '')
  return (
    <div className="qf-ac__shell" data-kind="shell">
      {item.command && (
        <div className="qf-ac__shellcmd">
          <span className="qf-ac__shellprompt" aria-hidden>
            !
          </span>
          <code>{item.command}</code>
          {!item.done && <span className="qf-ac__workmeta">running…</span>}
        </div>
      )}
      {out && <Code code={out} label="output" maxLines={30} />}
      {err && <Code code={err} label="stderr" tone="error" maxLines={20} />}
      {item.done && !out && !err && <span className="qf-ac__shellempty">(no output)</span>}
    </div>
  )
})

/** A note saved to memory (`#`). */
export const MemoryNote = memo(function MemoryNote({ item }: { item: Of<'memory'> }) {
  return (
    <div className="qf-ac__notice qf-ac__notice--memory" data-kind="memory" title={item.text}>
      <span className="qf-ac__evlabel">Saved to memory</span> {item.text}
    </div>
  )
})
