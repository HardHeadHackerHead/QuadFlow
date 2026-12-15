import type { RunStatus } from './model'

const LABEL: Record<RunStatus, string> = { running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' }

/** Status of a run: a spinner while it runs, else check / cross / stop square. */
export function StatusGlyph({ status, background }: { status: RunStatus; background?: boolean }) {
  const label = LABEL[status] + (background && status === 'running' ? ' in the background' : '')
  return (
    <span className={`qf-ac__sg qf-ac__sg--${status}${background ? ' qf-ac__sg--bg' : ''}`} title={label} aria-label={label} role="img">
      {status === 'running' ? (
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : status === 'done' ? (
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : status === 'error' ? (
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <rect x="4.5" y="4.5" width="7" height="7" rx="1.5" fill="currentColor" />
        </svg>
      )}
    </span>
  )
}
