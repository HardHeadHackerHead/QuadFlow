/**
 * Is the agent working (and since when)? The transcript's open turn, confirmed by the terminal's
 * output (`interaction/activity.ts`), ticking once a second while a turn is open. Shared by the
 * dock's status row and the composer's send button.
 */
import { useEffect, useRef, useState } from 'react'
import type { Transcript } from '../transcript'
import { inferActivity, type Activity } from '../interaction/activity'
import type { TerminalWatch, TerminalWatchState } from '../interaction/terminal'

const IDLE: Activity = { working: false, pending: false, pendingTool: false, since: null }

export function useActivity(transcript: Transcript | undefined, watch: TerminalWatch | null, state: TerminalWatchState): { activity: Activity; now: number } {
  const [now, setNow] = useState(() => Date.now())
  // When the transcript last changed.
  const changedAt = useRef<number | null>(null)
  const rev = useRef(transcript?.rev)
  if (transcript && rev.current !== transcript.rev) {
    rev.current = transcript.rev
    changedAt.current = Date.now()
  }
  // The freshest output time (the watcher notifies at most twice a second).
  const lastOutputAt = watch?.state.lastOutputAt ?? state.lastOutputAt
  const activity = transcript
    ? inferActivity({
        items: transcript.items,
        now,
        lastOutputAt,
        hasOutputSignal: state.hasSignal,
        lastTranscriptAt: changedAt.current,
        exited: state.exited,
      })
    : IDLE

  useEffect(() => {
    if (!activity.pending) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [activity.pending])
  useEffect(() => setNow(Date.now()), [transcript?.rev, state.lastOutputAt])
  return { activity, now }
}
