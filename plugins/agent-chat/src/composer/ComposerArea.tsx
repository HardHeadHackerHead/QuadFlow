/**
 * The bottom of the chat: the dock fused onto the composer card, centered in the message column.
 *
 *   ┌ dock ─────────────────────────────┐  topRows (agents strip — ChatView), approval / question
 *   │                                   │  queued messages (QueueRows)
 *   │                                   │  status: working · Esc to stop / exited / notices
 *   ├ composer card ────────────────────┤
 *   │ text …                            │
 *   │ +  Mode  Model        ◔  [send]   │
 *   └───────────────────────────────────┘
 *
 * Owns what dock and composer share: the terminal watch, whether the agent works, Stop (one Esc,
 * then a lock: two Esc open Claude Code's rewind), the queue editor and the dock's notices.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { emptyTranscript, type Transcript } from '../transcript'
import { ApprovalDockView, useApprovals } from '../approvals/ApprovalDock'
import { useTerminalWatch } from '../interaction/terminal'
import { Composer, type ComposerHandle, type SentMessage } from '../interaction/Composer'
import { encodeMessage, hasMention } from '../interaction/input'
import { Dock } from '../dock/Dock'
import { QueueRows } from '../dock/QueueRows'
import { spinnerOnScreen } from '../interaction/activity'
import { StatusRow, type DockNotice } from '../dock/StatusRow'
import { useActivity } from '../dock/useActivity'
import { ESC, SEND_NOW } from './keys'
import { useQueueEditor } from './useQueueEditor'
import { pulledText } from './queueEdit'
import { composerBus } from './bus'

/** After Stop, ignore further presses this long. */
const STOP_LOCK_MS = 2000
const NOTICE_MS = 8000

export interface ComposerAreaProps {
  ctx: PluginContext
  terminalId: string
  providerId: string
  cwd: string
  transcript: Transcript | undefined
  /** Rows at the top of the dock, owned by others (the agents strip). The approval / question slot follows them. */
  topRows?: ReactNode
  onSent: (m: SentMessage) => void
  /** A message queued from the composer the transcript does not list yet ("Queuing…"). */
  queuing?: string | null
}

/** Until the session is read: the approvals hook needs a transcript. */
const NO_TRANSCRIPT = emptyTranscript()

const displayNames = new Map<string, string>()

/** The provider's display name ("Claude Code", "Codex"). */
function useAgentName(ctx: PluginContext, providerId: string): string {
  const [name, setName] = useState(() => displayNames.get(providerId) ?? (providerId === 'claude-code' ? 'Claude Code' : providerId === 'codex' ? 'Codex' : 'the agent'))
  useEffect(() => {
    let alive = true
    ctx.agents
      .providers()
      .then((list) => {
        const n = list.find((x) => x.id === providerId)?.displayName
        if (n) {
          displayNames.set(providerId, n)
          if (alive) setName(n)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [ctx, providerId])
  return name
}

export function ComposerArea(p: ComposerAreaProps) {
  const { ctx, terminalId, providerId, transcript } = p
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const { activity, now } = useActivity(transcript, watch, state)
  const agent = useAgentName(ctx, providerId)
  // The approval / question slot (src/approvals/). Its keys (digits, Esc) act only while the
  // composer is empty, and run before the composer's own Esc (capture phase).
  const approvals = useApprovals(ctx, terminalId, transcript ?? NO_TRANSCRIPT)
  const composer = useRef<ComposerHandle>(null)
  const [notices, setNotices] = useState<DockNotice[]>([])
  const [stopping, setStopping] = useState(false)
  const [editing, setEditing] = useState<{ texts: string[]; count: number } | null>(null)
  const lastStop = useRef(0)
  const noticeId = useRef(0)

  const dismiss = useCallback((id: number) => setNotices((cur) => cur.filter((n) => n.id !== id)), [])
  const notify = useCallback(
    (text: string, tone: 'info' | 'error', action?: DockNotice['action']) => {
      const id = ++noticeId.current
      setNotices((cur) => [...cur.filter((n) => n.text !== text).slice(-2), { id, text, tone, action }])
      if (!action) setTimeout(() => dismiss(id), tone === 'error' ? NOTICE_MS * 2 : NOTICE_MS)
    },
    [dismiss],
  )

  useEffect(() => {
    if (!activity.working) setStopping(false)
  }, [activity.working])

  const write = useCallback(
    async (data: string) => {
      if (!watch) return
      try {
        await watch.write(data)
      } catch (e) {
        notify(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`, 'error')
      }
    },
    [watch, notify],
  )

  const stop = useCallback(() => {
    if (!watch || Date.now() - lastStop.current < STOP_LOCK_MS) return
    lastStop.current = Date.now()
    setStopping(true)
    void write(ESC)
    setTimeout(() => setStopping(false), STOP_LOCK_MS)
  }, [watch, write])

  const sendNow = useCallback(async () => {
    for (const k of SEND_NOW) {
      await write(k)
      await new Promise((r) => setTimeout(r, 30))
    }
  }, [write])

  const claude = providerId === 'claude-code'
  const queued = transcript?.queued ?? []
  const editor = useQueueEditor({
    ctx,
    terminalId,
    watch,
    transcript,
    enabled: claude && !!watch && state.hasSignal,
    onPulled: (texts) => {
      setEditing({ texts, count: texts.length })
      composer.current?.setText(pulledText(texts))
    },
    notify,
  })

  // Esc while editing: queue the messages again as they were.
  const putBack = useCallback(() => {
    const e = editing
    setEditing(null)
    composer.current?.setText('')
    if (!e || !watch) return
    void (async () => {
      try {
        for (const t of e.texts) await watch.send(encodeMessage(t, { paste: hasMention(t) }))
      } catch (err) {
        notify(`Could not queue the messages again: ${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    })()
  }, [editing, watch, notify])

  const onSent = useCallback(
    (m: SentMessage) => {
      setEditing(null)
      p.onSent(m)
    },
    [p.onSent],
  )

  const approvalOpen = !!approvals.view

  // Edit & resend / rewind (src/nav/): text put back into the composer.
  useEffect(
    () =>
      composerBus.onPrefill(terminalId, (text, mode) => {
        if (mode === 'insert') {
          composer.current?.insertText(text)
          return
        }
        setEditing(null)
        composer.current?.setText(text)
        composer.current?.focus()
      }),
    [terminalId],
  )

  return (
    <div className="qf-ac__bottom" data-testid="agent-chat-bottom">
      <div className="qf-ac__unit">
        <Dock>
          {p.topRows}
          <ApprovalDockView approvals={approvals} cwd={p.cwd} />
          <QueueRows
            items={queued}
            optimistic={p.queuing}
            editable={claude && !!watch && state.hasSignal}
            busy={editor.busy}
            onEdit={() => editor.start({ kind: 'edit' })}
            onRemove={(index) => editor.start({ kind: 'remove', index })}
            onSendNow={() => void sendNow()}
          />
          {editing && (
            <div className="qf-ac__dockrow qf-ac__dedit" data-testid="agent-chat-editing">
              <span className="qf-ac__dstext">
                Editing {editing.count === 1 ? 'a queued message' : `${editing.count} queued messages`} — <kbd>Enter</kbd> queues {editing.count === 1 ? 'it' : 'them'} again
              </span>
              <button className="qf-ac__dockbtn" onClick={putBack} title="Queue the messages again unchanged (Esc)">
                Put back
              </button>
              <button
                className="qf-ac__dockbtn"
                onClick={() => {
                  setEditing(null)
                  composer.current?.setText('')
                }}
                title="Drop the queued messages"
              >
                Discard
              </button>
            </div>
          )}
          <StatusRow agent={agent} activity={activity} now={now} exited={state.exited} stopping={stopping} awaitingApproval={approvalOpen} notices={notices} onDismiss={dismiss} spinner={claude && activity.working && watch ? spinnerOnScreen(watch.screen()) : null} />
        </Dock>
        <Composer
          ref={composer}
          ctx={ctx}
          terminalId={terminalId}
          providerId={providerId}
          cwd={p.cwd}
          agent={agent}
          transcript={transcript}
          watch={watch}
          termState={state}
          working={activity.working}
          approvalOpen={approvalOpen}
          editingQueue={editing?.count ?? 0}
          canEditQueue={claude && queued.length > 0 && !editor.busy}
          onSent={onSent}
          onStop={stop}
          onSendNow={() => void sendNow()}
          onEditQueue={() => editor.start({ kind: 'edit' })}
          onCancelEdit={putBack}
          notify={notify}
        />
      </div>
    </div>
  )
}
