/**
 * Rewind to here / Edit & resend from a message's hover actions: a confirm dialog that shows what
 * rewinding would restore (the files Claude edited since that message), then drives Claude Code's
 * own rewind menu (`rewind.ts`) and puts the message's text into the composer.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../transcript'
import { useTerminalWatch } from '../interaction/terminal'
import { useActivity } from '../dock/useActivity'
import { encodeMessage } from '../interaction/input'
import { clearInputKeys } from '../composer/keys'
import { composerBus } from '../composer/bus'
import { relPath } from '../rows/diffLines'
import { fileChanges, filesLabel, type FileChange } from './turns'
import { driveRewind, planRewind, type RewindMode } from './rewind'
import type { ChatActions, UserItem } from './actions'

export interface Pending {
  item: UserItem
  intent: 'rewind' | 'edit'
  files: FileChange[]
  /** The code actions make sense (Claude edited files since; a checkpoint exists). */
  codeOk: boolean
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export function useRewind(o: { ctx: PluginContext; terminalId: string; providerId: string; transcript: Transcript | undefined; cwd: string }): { actions: ChatActions; dialog: ReactNode } {
  const { ctx, terminalId, transcript } = o
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const { activity } = useActivity(transcript, watch, state)
  const [pending, setPending] = useState<Pending | null>(null)
  const [mode, setMode] = useState<RewindMode>('conversation')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tRef = useRef(transcript)
  tRef.current = transcript

  const canRewind = o.providerId === 'claude-code' && state.hasSignal && !state.exited

  const open = useCallback((item: UserItem, intent: 'rewind' | 'edit') => {
    const items = tRef.current?.items ?? []
    const at = items.findIndex((x) => x.id === item.id)
    if (at < 0) return
    const files = fileChanges(items, at)
    const anyCheckpoint = items.some((x) => x.kind === 'user' && x.checkpoint)
    const codeOk = files.length > 0 && (!anyCheckpoint || !!item.checkpoint)
    setPending({ item, intent, files, codeOk })
    setMode(intent === 'rewind' && codeOk ? 'both' : 'conversation')
    setError(null)
  }, [])

  const actions = useMemo<ChatActions>(() => ({ rewind: open, canRewind }), [open, canRewind])

  const run = useCallback(async () => {
    const p = pending
    const items = tRef.current?.items ?? []
    if (!p || !watch) return
    const plan = planRewind(items, p.item.id)
    if (!plan) {
      setError('This message cannot be found in the rewind menu (it is before the last compaction, or has no text).')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const r = await driveRewind(
        {
          write: (d) => watch.write(d),
          screen: () => watch.screen(),
          command: async (text) => {
            // Start from an empty prompt (a draft in the terminal would swallow the command).
            for (const k of clearInputKeys('\n\n')) {
              await watch.write(k)
              await sleep(25)
            }
            await watch.send(encodeMessage(text))
          },
        },
        plan,
        mode,
      )
      if (!r.ok) {
        setError(r.error)
        return
      }
      if (r.mode !== 'code') {
        // The CLI put the prompt back into its input: move it into the composer.
        if (r.promptRestored)
          for (const k of clearInputKeys(p.item.text)) {
            await watch.write(k)
            await sleep(25)
          }
        composerBus.prefill(terminalId, p.item.text)
      }
      setPending(null)
    } catch (e) {
      setError(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }, [pending, watch, mode, terminalId])

  const showTerminal = useCallback(() => {
    ctx.ui.showTerminalView({ terminalId, viewId: 'chat', layout: 'split' }).catch(() => {})
  }, [ctx, terminalId])

  const dialog = pending ? (
    <RewindDialog
      p={pending}
      cwd={o.cwd}
      mode={mode}
      setMode={setMode}
      busy={busy}
      error={error}
      blocked={!canRewind ? 'Rewinding needs the agent’s terminal (Claude Code, running).' : activity.working ? 'The agent is working — stop it first (Esc), then rewind.' : state.prompt ? 'The terminal is asking for an approval — answer it first.' : null}
      onRun={() => void run()}
      onCancel={() => !busy && setPending(null)}
      onTerminal={showTerminal}
    />
  ) : null
  return { actions, dialog }
}

export function RewindDialog(p: {
  p: Pending
  cwd: string
  mode: RewindMode
  setMode: (m: RewindMode) => void
  busy: boolean
  error: string | null
  blocked: string | null
  onRun: () => void
  onCancel: () => void
  onTerminal: () => void
}) {
  const { item, intent, files, codeOk } = p.p
  const edit = intent === 'edit'
  let added = 0
  let removed = 0
  for (const f of files) {
    added += f.added
    removed += f.removed
  }
  const options: { mode: RewindMode; label: string; sub: string; disabled?: boolean }[] = edit
    ? [
        { mode: 'conversation', label: 'Keep the files as they are', sub: 'Only the conversation goes back to before this message.' },
        { mode: 'both', label: 'Restore the files too', sub: 'Also undo Claude’s edits since this message.', disabled: !codeOk },
      ]
    : [
        { mode: 'both', label: 'Conversation and code', sub: 'Remove the later messages and undo Claude’s edits.', disabled: !codeOk },
        { mode: 'conversation', label: 'Conversation only', sub: 'Remove the later messages; keep the files.' },
        { mode: 'code', label: 'Code only', sub: 'Undo Claude’s edits; keep the conversation.', disabled: !codeOk },
      ]
  return (
    <div
      className="qf-ac__modal"
      role="dialog"
      aria-modal="true"
      aria-label={edit ? 'Edit and resend' : 'Rewind'}
      data-testid="agent-chat-rewind"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          p.onCancel()
        } else if (e.key === 'Enter' && !p.busy && !p.blocked) {
          e.preventDefault()
          p.onRun()
        }
      }}
      onMouseDown={(e) => e.target === e.currentTarget && p.onCancel()}
    >
      <div className="qf-ac__dialog" tabIndex={-1} ref={(el) => el?.focus()}>
        <div className="qf-ac__dlghead">
          <RewindIcon />
          <span>{edit ? 'Edit & resend' : 'Rewind to before this message'}</span>
        </div>
        <blockquote className="qf-ac__dlgquote">{item.text}</blockquote>
        <div className="qf-ac__dlgsection">
          <div className="qf-ac__dlglabel">
            Changed since then
            {files.length > 0 && (
              <span className="qf-ac__dlgstat">
                {filesLabel(files.length)} <span className="qf-ac__plus">+{added}</span> <span className="qf-ac__minus">−{removed}</span>
              </span>
            )}
          </div>
          {files.length === 0 ? (
            <p className="qf-ac__dlgmuted">Claude edited no files after this message.</p>
          ) : (
            <ul className="qf-ac__dlgfiles">
              {files.slice(0, 8).map((f) => (
                <li key={f.path} title={f.path}>
                  <span className="qf-ac__dlgpath">{relPath(f.path, p.cwd)}</span>
                  {f.created && <span className="qf-ac__dlgnew">new</span>}
                  <span className="qf-ac__plus">+{f.added}</span>
                  {f.removed > 0 && <span className="qf-ac__minus">−{f.removed}</span>}
                </li>
              ))}
              {files.length > 8 && <li className="qf-ac__dlgmuted">and {files.length - 8} more</li>}
            </ul>
          )}
        </div>
        <div className="qf-ac__dlgopts" role="radiogroup">
          {options.map((o) => (
            <label key={o.mode} className={`qf-ac__dlgopt${o.disabled ? ' qf-ac__dlgopt--off' : ''}`}>
              <input type="radio" name="qf-ac-rewind" checked={p.mode === o.mode} disabled={o.disabled || p.busy} onChange={() => p.setMode(o.mode)} />
              <span>
                <span className="qf-ac__dlgoptlabel">{o.label}</span>
                <span className="qf-ac__dlgoptsub">{o.sub}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="qf-ac__dlgnote">
          {edit ? 'The message goes back into the composer to change and send. ' : 'The message goes back into the composer. '}
          Claude Code restores only files its edit tools changed (not shell-only changes, rarely subagent edits).
        </p>
        {(p.error || p.blocked) && (
          <div className="qf-ac__dlgerror" role="alert">
            {p.error ?? p.blocked}
            <button className="qf-ac__linkbtn" onClick={p.onTerminal}>
              Show terminal
            </button>
          </div>
        )}
        <div className="qf-ac__dlgfoot">
          <button className="qf-ac__btn" onClick={p.onCancel} disabled={p.busy}>
            Cancel
          </button>
          <button className="qf-ac__btn qf-ac__btn--primary" onClick={p.onRun} disabled={p.busy || !!p.blocked} data-testid="agent-chat-rewind-run">
            {p.busy ? 'Rewinding…' : edit ? 'Rewind & edit' : 'Rewind'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function RewindIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
