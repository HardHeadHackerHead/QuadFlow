/**
 * Turn rows of the main timeline (`nav/timeline.ts`): the fold between a prompt and its answer
 * ("Worked for 2m 13s · 4 files +45 −12 · 23 steps"), the footer of a turn without work, and the
 * time separator between turns far apart.
 */
import { memo, useEffect, useState } from 'react'
import { filesLabel, formatDuration, turnHeadline, type Turn } from '../nav/turns'
import { setTurnOpen } from '../nav/foldStore'
import { gapLabel } from '../nav/timeline'
import { relPath } from './diffLines'

/** Re-render once a second while `on`. */
function useTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

export const TurnFold = memo(function TurnFold({ turn, open, cwd }: { turn: Turn; open: boolean; cwd: string }) {
  const running = turn.state === 'running'
  const now = useTick(running)
  const files = turn.files
  const fileTitle = files.map((f) => `${relPath(f.path, cwd)}  +${f.added} −${f.removed}${f.created ? '  (new)' : ''}`).join('\n')
  return (
    <div className={`qf-ac__fold qf-ac__fold--${turn.state}${open ? ' qf-ac__fold--open' : ''}`} data-kind="fold" data-testid="agent-chat-fold">
      <button className="qf-ac__foldhead" onClick={() => setTurnOpen(turn.id, !open)} aria-expanded={open} title={open ? 'Hide the work of this turn' : 'Show the work of this turn'}>
        <span className="qf-ac__foldchev" aria-hidden />
        {running && <span className="qf-ac__foldspin" aria-hidden />}
        <span className="qf-ac__foldtitle">{turnHeadline(turn, now)}</span>
        {files.length > 0 && (
          <span className="qf-ac__foldfiles" title={fileTitle}>
            <span className="qf-ac__folddot" aria-hidden>
              ·
            </span>
            {filesLabel(files.length)}
            {turn.added > 0 && <span className="qf-ac__plus">+{turn.added}</span>}
            {turn.removed > 0 && <span className="qf-ac__minus">−{turn.removed}</span>}
          </span>
        )}
        {turn.steps > 0 && (
          <span className="qf-ac__foldsteps">
            <span className="qf-ac__folddot" aria-hidden>
              ·
            </span>
            {turn.steps === 1 ? '1 step' : `${turn.steps} steps`}
          </span>
        )}
        <span className="qf-ac__foldrule" aria-hidden />
      </button>
    </div>
  )
})

/** Under a turn without work: "8s", or "You stopped after 12s". */
export const TurnFoot = memo(function TurnFoot({ turn }: { turn: Turn }) {
  const text = turn.state === 'interrupted' ? turnHeadline(turn) : turn.durationMs !== null ? `Answered in ${formatDuration(turn.durationMs)}` : ''
  if (!text) return null
  return (
    <div className={`qf-ac__turnfoot qf-ac__turnfoot--${turn.state}`} data-kind="foot">
      {text}
    </div>
  )
})

export const TimeGap = memo(function TimeGap({ at }: { at: number }) {
  return (
    <div className="qf-ac__gap" data-kind="gap" role="separator">
      <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
        {gapLabel(at)}
      </time>
    </div>
  )
})
