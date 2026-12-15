/**
 * "Run" on a `! command` line in a message (Claude Code's shell prefix): types the line into the
 * agent's terminal, which runs it in the session — the output lands in the conversation, like
 * typing it at the prompt. Only in a live Claude Code chat; enabled while the agent is idle (typed
 * while it works, the line would only be queued as a message).
 */
import { useState } from 'react'
import { bangCommand, useChatActions } from '../nav/actions'

export function RunButton({ text, compact = false }: { text: string; compact?: boolean }) {
  const actions = useChatActions()
  const [state, setState] = useState<'idle' | 'sent' | 'failed'>('idle')
  const line = bangCommand(text)
  if (!line || !actions?.run) return null
  const ready = !!actions.canRun
  const title = ready ? `Run in the agent's terminal:\n${line}` : 'Wait until the agent is idle to run this'
  return (
    <button
      className={`qf-ac__runbtn${compact ? ' qf-ac__runbtn--compact' : ''}${state === 'sent' ? ' qf-ac__runbtn--sent' : ''}`}
      disabled={!ready}
      title={title}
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
