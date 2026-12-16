/**
 * The approval / question slot of the dock above the composer. Shows, while the agent waits for
 * the user:
 *
 * - a tool permission prompt (screen-detected, believed while the transcript has a call waiting
 *   for its result or Claude Code's process status says it waits) → `PermissionPanel`,
 * - the plan approval of an ExitPlanMode call → `PermissionPanel` with the plan,
 * - a titled confirmation dialog such as "Switch model?" after `/model` → `PermissionPanel`,
 * - the AskUserQuestion dialog read from the screen (Claude Code 2.1.3xx writes the call to the
 *   transcript only together with its answer) → `AskPanel` per question, `AskReviewPanel` for
 *   the review step; or, where the transcript has the call while it waits (older versions), one
 *   `AskPanel` for all questions (keys only once the dialog is confirmed on screen).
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
import { askOnScreen, parseAskInput, parseAskScreen, type AskAnswer, type ScreenAsk, type ScreenQuestion } from './ask'
import { runSteps, type KeyTarget } from './driver'
import { askSteps, chatAboutSteps, permissionSteps, previewCursorSteps, reviewSteps, screenAskSteps, tabSteps, type PermissionChoice, type Step } from './keys'
import { promptSubject } from './options'
import { pendingInteraction, type PendingInteraction, type ToolItem } from './pending'
import { isWaiting, useProcessStatus, useTerminalAgent, type ProcStatus } from './processStatus'
import { PermissionPanel } from './PermissionPanel'
import { AskPanel, AskReviewPanel } from './AskPanel'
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
  /** The question dialog as read from the screen (one question, or the review step). */
  | { kind: 'screenAsk'; ask: ScreenAsk }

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
  // Claude Code: follow its process status all along — a question dialog is only visible on the
  // screen and in the status ("waiting"), never in the transcript while it is open.
  const status = useProcessStatus(ctx, isClaude ? (agent?.sessionId ?? null) : null, !!pending || !!state.prompt || isClaude)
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

  // The question dialog read from the screen, while Claude Code waits for input (or while one is
  // shown, until it leaves the screen). Kept as long as its key (the step) stays the same.
  const [screenAsk, setScreenAsk] = useState<ScreenAsk | null>(null)
  const waiting = isWaiting(status)
  const lookForAsk = isClaude && !!watch && state.hasSignal && !state.exited && pending?.kind !== 'ask' && (waiting || status === null || !!screenAsk)
  useEffect(() => {
    if (!lookForAsk || !watch) {
      setScreenAsk(null)
      return
    }
    const read = () => {
      const next = parseAskScreen(watch.markedScreen())
      setScreenAsk((cur) => (cur?.key === next?.key && sameLive(cur, next) ? cur : next))
    }
    read()
    const t = setInterval(read, 500)
    return () => clearInterval(t)
  }, [lookForAsk, watch])
  // A status that says the agent is busy again: the dialog left (the screen may still show it).
  const shownAsk = screenAsk && (waiting || status === null) ? screenAsk : null

  // A new pending call / prompt: forget the last error.
  const key = pending?.item.toolUseId ?? shownAsk?.key ?? state.prompt?.signature ?? ''
  useEffect(() => setError(null), [key])

  const view = useMemo<ApprovalView | null>(() => {
    if (state.exited) return null
    if (pending?.kind === 'ask') {
      const qs = parseAskInput(pending.item.input)
      const live = !!watch && state.hasSignal && (askOnScreen(watch.screen(), qs) || isWaiting(status))
      return { kind: 'ask', pending, live }
    }
    if (shownAsk) return { kind: 'screenAsk', ask: shownAsk }
    const prompt = state.prompt
    if (!prompt) return null
    // A titled confirmation (e.g. "Switch model?" after /model): not about a tool call, and its
    // shape alone is strict enough (rule, heading question, options from Yes, nothing after).
    if (prompt.form === 'dialog') return { kind: 'permission', prompt, pending: null }
    if (pending?.kind === 'plan') return { kind: 'plan', prompt, pending }
    // A prompt is only believed while a call waits for its result, or the process says it waits.
    if (pending || isWaiting(status)) return { kind: 'permission', prompt, pending }
    return null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.exited, state.prompt, state.hasSignal, pending, status, watch, tick, shownAsk])

  const answer = useCallback(
    async (steps: Step[], holdMs = 1500) => {
      if (!watch || busy) return
      setError(null)
      setBusy(true)
      watch.hidePrompt(holdMs)
      const target: KeyTarget = {
        write: (d) => watch.write(d),
        screen: () => watch.screen(),
        message: (text) => watch.send(encodeMessage(text)).then(() => {}),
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
  if (v.kind === 'screenAsk') {
    const canWrite = !!a.watch && !!a.watch.state.hasSignal
    if (v.ask.kind === 'review') {
      return (
        <AskReviewPanel
          key={v.ask.key}
          items={v.ask.items}
          incomplete={v.ask.incomplete}
          live
          canWrite={canWrite}
          busy={a.busy}
          error={a.error}
          onSubmit={() => void a.answer(reviewSteps(true), 3000)}
          onCancel={() => void a.answer(reviewSteps(false), 1500)}
          onTerminal={a.focusTerminal}
        />
      )
    }
    const s = v.ask
    return (
      <AskPanel
        key={s.key}
        item={screenItem(s)}
        live
        canWrite={canWrite}
        busy={a.busy}
        error={a.error}
        initial={[{ picked: s.checked.flatMap((on, i) => (on ? [i] : [])), other: null }]}
        step={stepLabel(s)}
        tabs={s.tabs}
        current={s.current}
        onTab={s.current >= 0 ? (i) => void a.answer(tabSteps(s.current, i), 800) : undefined}
        submitLabel={submitLabel(s)}
        onSubmit={(answers) => void a.answer(screenAskSteps(s, answers[0] ?? { picked: [], other: null }), 3000)}
        onChat={() => void a.answer(chatAboutSteps(s), 1500)}
        noOther={s.layout === 'preview'}
        livePreview={s.preview}
        onPick={s.layout === 'preview' ? (i) => void a.answer(previewCursorSteps(i), 300) : undefined}
        onTerminal={a.focusTerminal}
      />
    )
  }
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
  const subject = v.prompt.form === 'dialog' ? { kind: 'dialog' as const, title: v.prompt.title, target: null, note: null } : promptSubject(item, v.prompt.title)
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

/** A stand-in tool item for a question read from the screen (`AskPanel` reads `input.questions`). */
function screenItem(s: ScreenQuestion): ToolItem {
  const q = s.question
  return {
    kind: 'tool',
    id: `screen-ask:${s.key}`,
    at: null,
    toolUseId: `screen-ask:${s.key}`,
    name: 'AskUserQuestion',
    input: {
      questions: [
        {
          question: q.question,
          header: q.header,
          multiSelect: q.multiSelect,
          options: q.options.map((o) => ({ label: o.label, description: o.description })),
        },
      ],
    },
    result: null,
  }
}

/** "Question 2 of 3" from the tab bar (the highlighted tab is the one shown). */
function stepLabel(s: ScreenQuestion): string | undefined {
  if (s.tabs.length < 2 || s.current < 0) return undefined
  return `Question ${s.current + 1} of ${s.tabs.length}`
}

/** "Next" while other questions still wait, else "Answer". */
function submitLabel(s: ScreenQuestion): string {
  if (s.action && /^next$/i.test(s.action)) return 'Next'
  const open = s.tabs.filter((t, i) => !t.done && i !== s.current).length
  return open > 0 ? 'Next' : 'Answer'
}

/** Same cursor and preview (the parts of a dialog step that change without changing its key). */
function sameLive(a: ScreenAsk | null, b: ScreenAsk | null): boolean {
  if (a?.kind !== 'question' || b?.kind !== 'question') return true
  return a.cursor === b.cursor && a.preview?.index === b.preview?.index && a.preview?.text === b.preview?.text
}
