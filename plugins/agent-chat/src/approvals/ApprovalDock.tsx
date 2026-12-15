/**
 * The approval / question slot of the dock above the composer. Shows, while the agent waits for
 * the user:
 *
 * - a tool permission prompt (screen-detected, believed while the transcript has a call waiting
 *   for its result or Claude Code's process status says it waits) → `PermissionPanel`,
 * - the plan approval of an ExitPlanMode call → `PermissionPanel` with the plan,
 * - an AskUserQuestion call (from the transcript; keys only once the dialog is confirmed on
 *   screen) → `AskPanel`.
 *
 * Renders nothing otherwise. `useApprovals` is the same logic as a hook for hosts that need to
 * know whether the slot is in use (the composer dock hides "Working…" and disables the mode pill then).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../parse'
import { encodeMessage } from '../interaction/input'
import type { PermissionPrompt } from '../interaction/prompt'
import { useTerminalWatch, type TerminalWatch } from '../interaction/terminal'
import { askOnScreen, parseAskInput, type AskAnswer } from './ask'
import { runSteps, type KeyTarget } from './driver'
import { askSteps, permissionSteps, type PermissionChoice, type Step } from './keys'
import { promptSubject } from './options'
import { pendingInteraction, type PendingInteraction } from './pending'
import { isWaiting, useProcessStatus, useTerminalAgent, type ProcStatus } from './processStatus'
import { PermissionPanel } from './PermissionPanel'
import { AskPanel } from './AskPanel'
import '../styles/approvals.css'

export interface ApprovalDockProps {
  ctx: PluginContext
  terminalId: string
  transcript: Transcript
  /** Agent's working directory (relative paths in the card); optional. */
  cwd?: string
}

export type ApprovalView =
  | { kind: 'permission'; prompt: PermissionPrompt; pending: PendingInteraction | null }
  | { kind: 'plan'; prompt: PermissionPrompt; pending: PendingInteraction }
  | { kind: 'ask'; pending: PendingInteraction; live: boolean }

export interface Approvals {
  view: ApprovalView | null
  watch: TerminalWatch | null
  status: ProcStatus | null
  providerId: string | null
  busy: boolean
  error: string | null
  /** Play keys into the terminal; `holdMs`: hide the screen prompt meanwhile. */
  answer: (steps: Step[], holdMs?: number) => Promise<void>
  focusTerminal: () => void
}

/** How long a question card waits for the transcript to confirm the answer before saying so. */
const CONFIRM_MS = 8000

export function useApprovals(ctx: PluginContext, terminalId: string, transcript: Transcript): Approvals {
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const agent = useTerminalAgent(ctx, terminalId)
  const pending = useMemo(() => pendingInteraction(transcript.items), [transcript.items, transcript.rev])
  const isClaude = agent?.providerId === 'claude-code'
  const status = useProcessStatus(ctx, isClaude ? (agent?.sessionId ?? null) : null, !!pending || !!state.prompt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  // While a question waits, look at the screen regularly (the watcher only reports prompts).
  const asking = pending?.kind === 'ask'
  useEffect(() => {
    if (!asking) return
    const t = setInterval(() => setTick((n) => n + 1), 700)
    return () => clearInterval(t)
  }, [asking])

  // A new pending call / prompt: forget the last error.
  const key = pending?.item.toolUseId ?? state.prompt?.signature ?? ''
  useEffect(() => setError(null), [key])

  const view = useMemo<ApprovalView | null>(() => {
    if (state.exited) return null
    if (pending?.kind === 'ask') {
      const qs = parseAskInput(pending.item.input)
      const live = !!watch && state.hasSignal && (askOnScreen(watch.screen(), qs) || isWaiting(status))
      return { kind: 'ask', pending, live }
    }
    const prompt = state.prompt
    if (!prompt) return null
    if (pending?.kind === 'plan') return { kind: 'plan', prompt, pending }
    // A prompt is only believed while a call waits for its result, or the process says it waits.
    if (pending || isWaiting(status)) return { kind: 'permission', prompt, pending }
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.exited, state.prompt, state.hasSignal, pending, status, watch, tick])

  const answer = useCallback(
    async (steps: Step[], holdMs = 1500) => {
      if (!watch || busy) return
      setError(null)
      setBusy(true)
      watch.hidePrompt(holdMs)
      const target: KeyTarget = {
        write: (d) => watch.write(d),
        screen: () => watch.screen(),
        message: (text) => watch.send(encodeMessage(text)),
      }
      try {
        const r = await runSteps(target, steps)
        if (!r.ok) setError(r.error)
      } finally {
        setBusy(false)
      }
    },
    [watch, busy],
  )
  const focusTerminal = useCallback(() => void ctx.terminals.focus(terminalId).catch(() => {}), [ctx, terminalId])

  return { view, watch, status, providerId: agent?.providerId ?? null, busy, error, answer, focusTerminal }
}

export function ApprovalDock({ ctx, terminalId, transcript, cwd }: ApprovalDockProps) {
  const a = useApprovals(ctx, terminalId, transcript)
  return <ApprovalDockView approvals={a} cwd={cwd} />
}

/** Render the dock slot for already computed {@link Approvals}. */
export function ApprovalDockView({ approvals: a, cwd }: { approvals: Approvals; cwd?: string }) {
  const v = a.view
  const agentName = a.providerId === 'codex' ? 'Codex' : a.providerId === 'claude-code' ? 'Claude' : 'the agent'
  const [sentFor, setSentFor] = useState<string | null>(null)
  const [late, setLate] = useState(false)

  // A question answered from here: complain if the transcript does not confirm it in time.
  const askId = v?.kind === 'ask' ? v.pending.item.toolUseId : null
  useEffect(() => {
    setLate(false)
    if (!sentFor || sentFor !== askId) return
    const t = setTimeout(() => setLate(true), CONFIRM_MS)
    return () => clearTimeout(t)
  }, [sentFor, askId])

  if (!v) return null
  if (v.kind === 'ask') {
    const item = v.pending.item
    const submit = (answers: AskAnswer[]) => {
      setSentFor(item.toolUseId)
      void a.answer(askSteps(parseAskInput(item.input), answers), 4000)
    }
    const error = a.error ?? (late && sentFor === item.toolUseId && v.live ? 'The terminal did not take the answer. Check the terminal and answer there.' : null)
    return (
      <AskPanel
        key={item.toolUseId}
        item={item}
        live={v.live}
        canWrite={!!a.watch && !!a.watch.state.hasSignal}
        busy={a.busy || (sentFor === item.toolUseId && !late && !a.error)}
        error={error}
        onSubmit={submit}
        onTerminal={a.focusTerminal}
      />
    )
  }
  const item = v.pending?.item ?? null
  const subject = promptSubject(item, v.prompt.title)
  const choose = (c: PermissionChoice) => {
    const steps = permissionSteps(v.prompt, c)
    void a.answer(steps, steps.length > 1 ? 5000 : 1500)
  }
  return (
    <PermissionPanel
      key={v.prompt.signature}
      prompt={v.prompt}
      subject={subject}
      item={item}
      cwd={cwd}
      agentName={agentName}
      busy={a.busy}
      error={a.error}
      onChoose={choose}
      onTerminal={a.focusTerminal}
    />
  )
}
