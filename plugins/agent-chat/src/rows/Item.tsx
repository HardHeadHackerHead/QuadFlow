import { memo, useReducer, type ReactNode } from 'react'
import { useChatActions, type UserItem } from '../nav/actions'
import { useTimeline } from '../nav/context'
import { RewindIcon } from '../nav/RewindDialog'
import { useRevealed } from './reveal'
import type { ChatItem } from '../parse'
import { CopyButton } from './CopyButton'
import { Images } from './Images'
import { Markdown } from './Markdown'
import { MemoryNote, Notice, PeerMessage, ShellRun, TaskEvent } from './Special'
import { Tool } from './Tool'
import { relativeTime } from './toolData'
import { useChatSettings } from '../settings/useChatLook'
import { LinkedNotice } from '../subagents/Linked'

/** Hover line of a message: relative time (refreshed on hover), copy, and the caller's actions. */
function Meta({ at, copy, children, lead }: { at: string | null; copy?: string; children?: ReactNode; lead?: ReactNode }) {
  const rel = relativeTime(at)
  const abs = at ? new Date(at).toLocaleString() : ''
  if (!rel && !copy && !children && !lead) return null
  return (
    <div className="qf-ac__meta">
      {lead}
      {rel && (
        <time dateTime={at ?? undefined} title={abs}>
          {rel}
        </time>
      )}
      {copy && <CopyButton text={copy} />}
      {children}
    </div>
  )
}

/** Your message's actions: rewind to before it, or rewind and edit it (Claude Code, live terminal). */
function UserActions({ item }: { item: UserItem }) {
  const actions = useChatActions()
  if (!actions?.canRewind || item.queued || !item.text.trim()) return null
  return (
    <>
      <button type="button" className="qf-ac__copy qf-ac__uact" onClick={() => actions.rewind(item, 'edit')} title="Rewind to before this message and edit it in the composer" data-testid="agent-chat-edit-resend">
        Edit &amp; resend
      </button>
      <button type="button" className="qf-ac__copy qf-ac__uact" onClick={() => actions.rewind(item, 'rewind')} title="Rewind the conversation and/or code to before this message (Claude Code /rewind)" data-testid="agent-chat-rewind-here">
        <RewindIcon />
        Rewind
      </button>
    </>
  )
}

/** A faint tick: Claude Code took a file checkpoint for this prompt. */
function Checkpoint() {
  return (
    <span className="qf-ac__checkpoint" title="Checkpoint — rewinding here can restore the files Claude edited after it" aria-label="Checkpoint">
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
        <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

/** "Copy turn" on a turn's final answer (main timeline). */
function CopyTurn({ id }: { id: string }) {
  const tl = useTimeline()
  if (!tl || tl.turnText(id) === null) return null
  return <CopyButton text={() => tl.turnText(id) ?? ''} label="Copy turn" />
}

export const Item = memo(function Item({ item, cwd }: { item: ChatItem; cwd: string }) {
  // Re-render on hover so the relative time is current (rows are memoized and otherwise static).
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const { thinking } = useChatSettings()
  const revealed = useRevealed(item.id)
  switch (item.kind) {
    case 'user':
      return (
        <div className="qf-ac__row qf-ac__row--user" data-kind="user" onMouseEnter={refresh}>
          {item.queued && <div className="qf-ac__queuedtag">Sent while Claude was working</div>}
          <div className="qf-ac__bubble">
            {item.text && <div className="qf-ac__usertext">{item.text}</div>}
            {item.images.length > 0 && <Images urls={item.images} />}
          </div>
          <Meta at={item.at} copy={item.text || undefined} lead={item.checkpoint ? <Checkpoint /> : undefined}>
            <UserActions item={item} />
          </Meta>
        </div>
      )
    case 'assistant':
      return (
        <div className="qf-ac__row qf-ac__row--assistant" data-kind="assistant" onMouseEnter={refresh}>
          <Markdown text={item.text} />
          <Meta at={item.at} copy={item.text}>
            <CopyTurn id={item.id} />
          </Meta>
        </div>
      )
    case 'thinking':
      if (thinking === 'hidden' && !revealed) return null
      return (
        <details className="qf-ac__thinking" data-kind="thinking" open={thinking === 'expanded' || revealed || undefined}>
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
