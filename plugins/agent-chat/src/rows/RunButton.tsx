/**
 * `! command` lines in messages (Claude Code's shell prefix): shown as a one-line command card —
 * the command, then Copy and Run on its right. Run types the line into the agent's terminal, which
 * runs it in the session (the output lands in the conversation), like typing it at the prompt.
 * Run only in a live Claude Code chat, enabled while the agent is idle (typed while it works, the
 * line would only be queued as a message).
 */
import { useEffect, useState } from 'react'
import { bangCommand, useChatActions } from '../nav/actions'
import { CopyButton } from './CopyButton'

/** The card for a one-line `! command` code block; null when `code` is not one. */
export function CommandBlock({ code }: { code: string }) {
  const line = bangCommand(code)
  if (!line) return null
  return (
    <div className="qf-ac__cmd" data-testid="agent-chat-command">
      <code className="qf-ac__cmdtext" title={line}>
        {line}
      </code>
      <span className="qf-ac__cmdacts">
        <CopyButton text={line} />
        <RunButton line={line} />
      </span>
    </div>
  )
}

function RunButton({ line }: { line: string }) {
  const actions = useChatActions()
  const [state, setState] = useState<'idle' | 'sent' | 'failed'>('idle')
  if (!actions?.run) return null
  const ready = !!actions.canRun
  return (
    <button
      className={`qf-ac__runbtn${state === 'sent' ? ' qf-ac__runbtn--sent' : ''}`}
      disabled={!ready}
      title={ready ? `Run in the agent's terminal:\n${line}` : 'Wait until the agent is idle to run this'}
      data-testid="agent-chat-run"
      onClick={async (e) => {
        e.stopPropagation()
        const ok = await actions.run!(line)
        setState(ok ? 'sent' : 'failed')
        setTimeout(() => setState('idle'), 1800)
      }}
    >
      <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden>
        <path d="M4.5 3v10l8-5z" fill="currentColor" />
      </svg>
      {state === 'sent' ? 'Sent' : state === 'failed' ? 'Failed' : 'Run'}
    </button>
  )
}

/**
 * A `! command` started with Run, while it runs: Claude Code writes the command and its output to
 * the transcript only when it finishes, so until then this card says it is running.
 */
export function RunningShell({ line, at }: { line: string; at: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((now - at) / 1000))
  const elapsed = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
  return (
    <div className="qf-ac__shellrun" role="status" data-testid="agent-chat-shell-running">
      <span className="qf-ac__spin" aria-hidden />
      <code className="qf-ac__cmdtext">{line}</code>
      <span className="qf-ac__shellrunmeta">Running · {elapsed}</span>
      <span className="qf-ac__shellrunhint">The output shows here when it finishes; the terminal shows it live.</span>
    </div>
  )
}
