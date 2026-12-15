/**
 * Above the composer: what the agent is doing now — working (with Stop), waiting for an approval
 * (the prompt from the terminal screen, with its options as buttons), or the terminal has exited.
 * Interaction area.
 */
import { useEffect, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../parse'
import { formatElapsed, inferActivity } from './activity'
import { ESC } from './input'
import { PermissionCard } from './PermissionCard'
import { useTerminalWatch } from './terminal'

export interface StatusBarProps {
  ctx: PluginContext
  terminalId: string
  transcript: Transcript
}

/** After Stop, ignore further clicks this long. */
const STOP_LOCK_MS = 2000

export function StatusBar({ ctx, terminalId, transcript }: StatusBarProps) {
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const lastStop = useRef(0)

  // When the transcript last changed.
  const changedAt = useRef<number | null>(null)
  const rev = useRef(transcript.rev)
  if (rev.current !== transcript.rev) {
    rev.current = transcript.rev
    changedAt.current = Date.now()
  }

  // Use the freshest output time (the watcher only notifies twice a second).
  const lastOutputAt = watch?.state.lastOutputAt ?? state.lastOutputAt
  const activity = inferActivity({
    items: transcript.items,
    now,
    lastOutputAt,
    hasOutputSignal: state.hasSignal,
    lastTranscriptAt: changedAt.current,
    exited: state.exited,
  })

  // Tick while a turn is open: elapsed time, and noticing the terminal went quiet.
  useEffect(() => {
    if (!activity.pending) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [activity.pending])
  useEffect(() => setNow(Date.now()), [transcript.rev, state.lastOutputAt])
  useEffect(() => {
    if (!activity.working) setStopping(false)
  }, [activity.working])

  const run = async (f: () => Promise<void>) => {
    setError(null)
    try {
      await f()
    } catch (e) {
      setError(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  if (state.exited) {
    return (
      <div className="qf-ac__statusbar qf-ac__statusbar--muted" data-testid="agent-chat-exited">
        The agent's terminal has exited.
      </div>
    )
  }

  // An approval prompt is only believed while a tool call is waiting for its result.
  if (state.prompt && activity.pendingTool && watch) {
    return (
      <>
        <PermissionCard prompt={state.prompt} onChoose={(key) => void run(() => watch.choose(key))} />
        {error && <div className="qf-ac__statusbar qf-ac__statusbar--error">{error}</div>}
      </>
    )
  }

  if (!activity.working) {
    return error ? <div className="qf-ac__statusbar qf-ac__statusbar--error">{error}</div> : null
  }

  // One Esc per click, then locked: two Esc in a row open Claude Code's rewind menu.
  const stop = () => {
    if (!watch || stopping || Date.now() - lastStop.current < STOP_LOCK_MS) return
    lastStop.current = Date.now()
    setStopping(true)
    void run(() => watch.write(ESC))
    setTimeout(() => setStopping(false), STOP_LOCK_MS)
  }
  return (
    <div className="qf-ac__statusbar" data-testid="agent-chat-working" role="status">
      <span className="qf-ac__pulse" aria-hidden />
      <span className="qf-ac__statustext">
        {stopping ? 'Stopping…' : 'Claude is working…'}
        {activity.since !== null && <span className="qf-ac__elapsed"> {formatElapsed(now - activity.since)}</span>}
      </span>
      {error && <span className="qf-ac__statuserr">{error}</span>}
      <button className="qf-ac__stop" onClick={stop} disabled={!watch || !state.hasSignal || stopping} title="Interrupt the agent (sends Esc to the terminal)" data-testid="agent-chat-stop">
        <span className="qf-ac__stopicon" aria-hidden />
        Stop
      </button>
    </div>
  )
}
