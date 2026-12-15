/**
 * The bottom of a chat whose agent is not running: in place of the composer, a card that says so
 * and resumes the session. Used by a terminal's chat after an app restart (the terminal waits to be
 * resumed) and by the session reader (a past session from History or the session list).
 */
import { useState } from 'react'

export interface ResumeDockProps {
  /** "This session isn't running". */
  title: string
  /** One line under it: what Resume does. */
  detail: string
  /** The button's label ("Resume session"). */
  label?: string
  /** A tag beside the label, e.g. an elevated approval mode the session resumes in. */
  tag?: string | null
  /** Resolves when the agent started; throws with the reason otherwise. */
  onResume: () => Promise<void>
}

export function ResumeDock({ title, detail, label = 'Resume session', tag, onResume }: ResumeDockProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const resume = async () => {
    setBusy(true)
    setError(null)
    try {
      await onResume()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="qf-ac__bottom" data-testid="agent-chat-bottom">
      <div className="qf-ac__unit">
        <div className="qf-ac__cbox qf-ac__resume" data-testid="agent-chat-resume-dock">
          <div className="qf-ac__resumetext">
            <span className="qf-ac__resumetitle">{title}</span>
            <span className="qf-ac__resumedetail">{error ?? detail}</span>
          </div>
          <button className="qf-ac__resumebtn" onClick={() => void resume()} disabled={busy} data-testid="agent-chat-resume" autoFocus>
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden>
              <path d="M4.5 3v10l8-5z" fill="currentColor" />
            </svg>
            {busy ? 'Starting…' : label}
            {tag && !busy && <span className="qf-ac__resumetag">{tag}</span>}
          </button>
        </div>
      </div>
    </div>
  )
}

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e))
