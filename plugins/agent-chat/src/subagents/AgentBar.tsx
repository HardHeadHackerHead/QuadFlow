/**
 * Instead of the composer while an agent is open. Claude Code lets you talk to a running subagent
 * yourself: select it in the agent panel below the prompt (↓, ↑/↓), press Enter to open its
 * transcript, and what you type goes to that agent until you open `main` again
 * (https://code.claude.com/docs/en/sub-agents#observe-and-steer-running-forks). The bar drives
 * exactly that with keystrokes (`cliPanel.ts`), checking every step on the terminal screen:
 *
 * - **Talk** opens the agent in the terminal; only once the CLI shows `Message @name…` does the
 *   composer turn on, labelled with the agent it talks to. Each send re-checks that the terminal
 *   still shows it. **Back to main** (and leaving this view) opens `main` again, so the chat's
 *   own composer never types into a subagent by surprise.
 * - **Stop** selects it in the panel and presses `x`.
 * - Anything that cannot be confirmed falls back to the terminal ("Talk in the terminal").
 * - A finished agent leaves the panel, so the bar is read-only then (Claude can still message it).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { encodeMessage } from '../interaction/input'
import { modelInfo } from '../rows/specialFormat'
import { useNow } from './context'
import { formatElapsed, runElapsed, type AgentRun, type AgentRuns } from './model'
import { panelTarget, usePanel } from './usePanel'

type Conn = { kind: 'idle' } | { kind: 'busy'; what: string } | { kind: 'on'; viewing: string } | { kind: 'error'; message: string }

const CLAUDE = 'claude-code'

export function AgentBar(p: { ctx: PluginContext; terminalId: string; providerId: string; run: AgentRun | undefined; runs: AgentRuns; onBack: () => void }) {
  const { ctx, terminalId, run, runs } = p
  const panel = usePanel(ctx, terminalId)
  const [conn, setConn] = useState<Conn>({ kind: 'idle' })
  const [text, setText] = useState('')
  const connected = useRef(false)
  const now = useNow(run?.status === 'running')
  connected.current = conn.kind === 'on'

  // Leaving the view (or another agent): give the terminal back to the main session.
  const panelRef = useRef(panel)
  panelRef.current = panel
  useEffect(() => {
    setConn({ kind: 'idle' })
    setText('')
    return () => {
      if (connected.current) void panelRef.current.main()
    }
  }, [run?.key])

  const fail = (message: string) => setConn({ kind: 'error', message })
  const talk = useCallback(async () => {
    if (!run) return
    setConn({ kind: 'busy', what: 'Opening the agent in the terminal…' })
    try {
      const r = await panel.open(panelTarget(run, runs))
      if (r.ok) setConn({ kind: 'on', viewing: r.viewing ?? run.name ?? run.agentType })
      else fail(r.reason)
    } catch (e) {
      fail(errText(e))
    }
  }, [panel, run, runs])

  const back = useCallback(async () => {
    setConn({ kind: 'busy', what: 'Back to the main session…' })
    try {
      const r = await panel.main()
      setConn(r.ok ? { kind: 'idle' } : { kind: 'error', message: r.reason })
    } catch (e) {
      fail(errText(e))
    }
  }, [panel])

  const send = useCallback(async () => {
    if (conn.kind !== 'on' || !text.trim()) return
    const expected = conn.viewing
    try {
      const v = await panel.viewing()
      if (!v || !sameAgent(v, expected)) {
        fail(`The terminal is no longer showing @${expected} (or its prompt is not empty). Open it again before sending.`)
        return
      }
      await panel.send(encodeMessage(text))
      setText('')
    } catch (e) {
      fail(errText(e))
    }
  }, [conn, panel, text])

  const stop = useCallback(async () => {
    if (!run) return
    const ok = await ctx.ui.confirm({ title: 'Stop agent', message: `Stop ${run.agentType}${run.description ? ` “${run.description}”` : ''}? Its work so far is kept.`, confirmLabel: 'Stop', danger: true })
    if (!ok) return
    setConn({ kind: 'busy', what: 'Stopping…' })
    try {
      const r = await panel.stop(panelTarget(run, runs))
      setConn(r.ok ? { kind: 'idle' } : { kind: 'error', message: r.reason })
    } catch (e) {
      fail(errText(e))
    }
  }, [ctx, panel, run, runs])

  const inTerminal = useCallback(async () => {
    try {
      await ctx.ui.showTerminalView({ terminalId, viewId: 'chat', layout: 'split' })
    } catch {
      // Already shown, or the host cannot: focusing is enough.
    }
    await ctx.terminals.focus(terminalId).catch(() => undefined)
  }, [ctx, terminalId])

  if (!run) {
    return (
      <div className="qf-ac__agentbar">
        <div className="qf-ac__agentbarline">
          <button className="qf-ac__pill" onClick={p.onBack}>
            ‹ Main session
          </button>
        </div>
      </div>
    )
  }

  const elapsed = formatElapsed(runElapsed(run, now))
  const facts = [run.status === 'running' ? (run.background ? 'Runs on its own in the background' : 'Runs on its own') : 'Finished', run.model && modelInfo(run.model).label, elapsed].filter(Boolean).join(' · ')
  const canTalk = p.providerId === CLAUDE && !run.codex && run.status === 'running'
  const who = run.name ? `@${run.name}` : `${run.agentType}${run.description ? `: ${run.description}` : ''}`

  if (conn.kind === 'on') {
    return (
      <div className="qf-ac__agentbar qf-ac__agentbar--talk" data-testid="agent-chat-agentbar">
        <div className="qf-ac__agentbarline">
          <span className="qf-ac__talkdot" aria-hidden />
          <span className="qf-ac__agentbartitle">
            Talking to <strong>@{conn.viewing}</strong> in the terminal
          </span>
          <span className="qf-ac__agentbarspace" />
          <button className="qf-ac__pill" onClick={() => void stop()}>
            Stop agent
          </button>
          <button className="qf-ac__pill qf-ac__pill--primary" onClick={() => void back()} title="Open the main session in the terminal again">
            Back to main
          </button>
        </div>
        <div className="qf-ac__talkbox">
          <textarea
            className="qf-ac__talkinput"
            value={text}
            placeholder={`Message @${conn.viewing}…`}
            rows={1}
            autoFocus
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
              if (e.key === 'Escape') e.stopPropagation() // Esc here does not leave the view
            }}
          />
          <button className="qf-ac__talksend" onClick={() => void send()} disabled={!text.trim()} title="Send to this agent (Enter)">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
              <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="qf-ac__agentbar" data-testid="agent-chat-agentbar">
      <div className="qf-ac__agentbarline">
        <span className="qf-ac__agentbartitle" title={who}>
          {run.codex ? 'Codex subagent' : 'Subagent'} · {facts}
        </span>
        <span className="qf-ac__agentbarspace" />
        {canTalk && panel.ready && (
          <>
            <button className="qf-ac__pill" onClick={() => void stop()} disabled={conn.kind === 'busy'}>
              Stop
            </button>
            <button className="qf-ac__pill qf-ac__pill--primary" onClick={() => void talk()} disabled={conn.kind === 'busy'} title="Open this agent in the terminal's agent panel and talk to it directly">
              Talk to {run.name ? `@${run.name}` : 'this agent'}
            </button>
          </>
        )}
        <button className="qf-ac__pill" onClick={p.onBack} title="Back to the main session (Esc)">
          Open parent
        </button>
      </div>
      {conn.kind === 'busy' && <div className="qf-ac__agentbarnote">{conn.what}</div>}
      {conn.kind === 'error' && (
        <div className="qf-ac__agentbarnote qf-ac__agentbarnote--error">
          {conn.message}{' '}
          <button className="qf-ac__linkbtn" onClick={() => void inTerminal()}>
            Talk in the terminal
          </button>
        </div>
      )}
      {conn.kind === 'idle' && canTalk && !panel.ready && (
        <div className="qf-ac__agentbarnote">
          The chat cannot reach the terminal here.{' '}
          <button className="qf-ac__linkbtn" onClick={() => void inTerminal()}>
            Talk to it in the terminal
          </button>
        </div>
      )}
      {conn.kind === 'idle' && !canTalk && !run.codex && p.providerId === CLAUDE && (
        <div className="qf-ac__agentbarnote">Finished agents leave the terminal&rsquo;s agent panel; ask Claude to message it to continue.</div>
      )}
    </div>
  )
}

/** The CLI truncates long names in `Message @name…`. */
function sameAgent(shown: string, expected: string): boolean {
  const a = shown.replace(/…$/, '').toLowerCase()
  const b = expected.replace(/…$/, '').toLowerCase()
  return a === b || a.startsWith(b) || b.startsWith(a)
}

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e))
