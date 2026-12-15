/**
 * AskUserQuestion, answerable from the chat: every question with clickable options (radio for
 * single-select, checkboxes for multi-select), an "Other" text field, then Submit — which plays
 * the matching keys into the terminal's question dialog (`keys.ts` `askSteps`). Keys are only sent
 * while the dialog is confirmed on screen (or Claude Code's status says it waits for input);
 * otherwise the card offers "Answer in terminal".
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { emptyAnswers, isAnswered, parseAskInput, pick, type AskAnswer } from './ask'
import type { ToolItem } from './pending'
import { useDockKeys } from './useDockKeys'

export interface AskPanelProps {
  item: ToolItem
  /** The dialog is on screen / the agent waits for input: keys may be sent. */
  live: boolean
  /** Keys can be written to the terminal at all. */
  canWrite: boolean
  busy: boolean
  error: string | null
  onSubmit: (answers: AskAnswer[]) => void
  onTerminal: () => void
  /** Answers to start from (e.g. the boxes already ticked in the terminal). */
  initial?: AskAnswer[]
  /** Shown next to the title, e.g. "Question 2 of 3". */
  step?: string
  /** Label of the submit button (default "Answer" / "Submit answers"). */
  submitLabel?: string
  /** Offer Claude Code's "Chat about this" (leave the dialog and talk about the question). */
  onChat?: () => void
  /** The dialog's tabs (several questions, read from the screen) and the one shown now. */
  tabs?: { label: string; done: boolean }[]
  current?: number
  /** Switch the dialog to tab `i` (`tabs.length`: the Submit / review tab). */
  onTab?: (i: number) => void
  /** The dialog has no "Other" text field (options with previews). */
  noOther?: boolean
  /** The preview the terminal shows now, for option `index` (options with previews). */
  livePreview?: { index: number; text: string } | null
  /** Called when an option is clicked (before submitting). */
  onPick?: (index: number) => void
}

/** Grow a textarea with its text (the terminal field is one line; long answers wrap here). */
function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

export function AskPanel(p: AskPanelProps) {
  // Keyed by the call: the transcript may hand over a new item object for the same call.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => parseAskInput(p.item.input), [p.item.toolUseId])
  const [answers, setAnswers] = useState<AskAnswer[]>(() => p.initial ?? emptyAnswers(questions))
  const [focusQ, setFocusQ] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setAnswers(p.initial ?? emptyAnswers(questions))
    setFocusQ(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions])

  const set = (qi: number, a: AskAnswer) => setAnswers((cur) => cur.map((x, i) => (i === qi ? a : x)))
  const choose = (qi: number, oi: number) => {
    const q = questions[qi]
    const next = pick(q, answers[qi], oi)
    set(qi, next)
    if (oi >= 0) p.onPick?.(oi)
    // Single-select: move on to the next unanswered question.
    if (!q.multiSelect && oi >= 0 && qi < questions.length - 1) setFocusQ(qi + 1)
  }
  const complete = questions.length > 0 && answers.every(isAnswered)
  const enabled = p.canWrite && p.live && !p.busy
  const submit = () => {
    if (complete && enabled) p.onSubmit(answers)
  }

  useDockKeys(ref, !p.busy && questions.length > 0, (key) => {
    const q = questions[focusQ]
    if (!q) return false
    if (/^[1-9]$/.test(key)) {
      const i = Number(key) - 1
      if (i < q.options.length) choose(focusQ, i)
      else if (i === q.options.length && !p.noOther) choose(focusQ, -1)
      else return false
      return true
    }
    if (key === 'Enter' && complete) {
      submit()
      return true
    }
    return false
  })

  if (questions.length === 0) return null
  return (
    <div ref={ref} className="qf-ac__appr qf-ac__appr--ask" role="dialog" aria-label="The agent asks" data-testid="agent-chat-ask">
      <div className="qf-ac__apprhead">
        <span className="qf-ac__appricon" aria-hidden>
          ?
        </span>
        <span className="qf-ac__apprtitle">{questions.length === 1 ? 'The agent asks' : `The agent asks ${questions.length} questions`}</span>
        {p.step && <span className="qf-ac__askstep">{p.step}</span>}
        <span className="qf-ac__apprspacer" />
        {p.onChat && (
          <button className="qf-ac__apprlink" onClick={p.onChat} disabled={!enabled} title="Leave the question and talk about it with the agent" data-testid="agent-chat-ask-chat">
            Chat about this
          </button>
        )}
        <button className="qf-ac__apprlink" onClick={p.onTerminal} title="Answer in the terminal">
          Terminal
        </button>
      </div>
      {p.tabs && p.tabs.length > 1 && (
        <div className="qf-ac__asktabs" role="tablist" aria-label="Questions">
          {p.tabs.map((t, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={i === p.current}
              className={`qf-ac__asktab${i === p.current ? ' qf-ac__asktab--on' : ''}${t.done ? ' qf-ac__asktab--done' : ''}`}
              onClick={() => i !== p.current && p.onTab?.(i)}
              disabled={!enabled || !p.onTab}
              data-testid={`agent-chat-ask-tab${i}`}
            >
              <span className="qf-ac__asktabmark" aria-hidden>
                {t.done ? '✓' : ''}
              </span>
              {t.label}
            </button>
          ))}
          <button
            role="tab"
            aria-selected={false}
            className="qf-ac__asktab qf-ac__asktab--submit"
            onClick={() => p.onTab?.(p.tabs!.length)}
            disabled={!enabled || !p.onTab}
            data-testid="agent-chat-ask-tabsubmit"
          >
            Review
          </button>
        </div>
      )}
      {questions.map((q, qi) => {
        const a = answers[qi]
        return (
          <fieldset key={qi} className={`qf-ac__askq${qi === focusQ ? ' qf-ac__askq--focus' : ''}`} onFocus={() => setFocusQ(qi)} data-testid={`agent-chat-ask-q${qi}`}>
            <legend className="qf-ac__askqtext">
              {q.header && <span className="qf-ac__qheader">{q.header}</span>}
              {q.question}
              {q.multiSelect && <span className="qf-ac__askhint"> · choose any</span>}
            </legend>
            <div className="qf-ac__askopts">
              {q.options.map((o, oi) => {
                const on = a.picked.includes(oi)
                return (
                  <button
                    key={oi}
                    className={`qf-ac__askopt${on ? ' qf-ac__askopt--on' : ''}`}
                    role={q.multiSelect ? 'checkbox' : 'radio'}
                    aria-checked={on}
                    onClick={() => choose(qi, oi)}
                    disabled={p.busy}
                    data-testid={`agent-chat-ask-q${qi}-o${oi}`}
                  >
                    <span className={`qf-ac__askmark qf-ac__askmark--${q.multiSelect ? 'check' : 'radio'}`} aria-hidden />
                    <kbd className="qf-ac__apprkey">{oi + 1}</kbd>
                    <span className="qf-ac__askoptbody">
                      <span className="qf-ac__askoptlabel">{o.label}</span>
                      {o.description && <span className="qf-ac__askoptdesc">{o.description}</span>}
                      {on && o.preview && <pre className="qf-ac__askpreview">{o.preview}</pre>}
                    </span>
                  </button>
                )
              })}
              {!p.noOther && (
              <div className={`qf-ac__askopt qf-ac__askopt--other${a.other !== null ? ' qf-ac__askopt--on' : ''}`}>
                <button
                  className="qf-ac__askotherbtn"
                  role={q.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={a.other !== null}
                  onClick={() => choose(qi, -1)}
                  disabled={p.busy}
                  data-testid={`agent-chat-ask-q${qi}-other`}
                >
                  <span className={`qf-ac__askmark qf-ac__askmark--${q.multiSelect ? 'check' : 'radio'}`} aria-hidden />
                  <kbd className="qf-ac__apprkey">{q.options.length + 1}</kbd>
                </button>
                <textarea
                  className="qf-ac__askother"
                  rows={1}
                  ref={autoGrow}
                  value={a.other ?? ''}
                  placeholder="Other…"
                  disabled={p.busy}
                  onChange={(e) => {
                    autoGrow(e.target)
                    set(qi, q.multiSelect ? { ...a, other: e.target.value } : { picked: [], other: e.target.value })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      if (complete) submit()
                      else if (qi < questions.length - 1) setFocusQ(qi + 1)
                    }
                  }}
                  data-testid={`agent-chat-ask-q${qi}-othertext`}
                />
              </div>
              )}
            </div>
            {p.livePreview && q.options[p.livePreview.index] && (
              <div className="qf-ac__asklive" data-testid="agent-chat-ask-livepreview">
                <span className="qf-ac__asklivehead">Preview · {q.options[p.livePreview.index].label}</span>
                <pre className="qf-ac__askpreview">{p.livePreview.text}</pre>
              </div>
            )}
          </fieldset>
        )
      })}
      <div className="qf-ac__apprfoot">
        {!p.canWrite ? (
          <span>This chat cannot type into the terminal: answer there.</span>
        ) : !p.live ? (
          <span>The question is not shown in the terminal right now.</span>
        ) : p.busy ? (
          <span>Sending your answers…</span>
        ) : (
          <span>
            <kbd>1</kbd>–<kbd>{(questions[focusQ]?.options.length ?? 0) + 1}</kbd> pick · <kbd>Enter</kbd> submit
          </span>
        )}
        {p.error && <span className="qf-ac__apprerr">{p.error}</span>}
        <span className="qf-ac__apprspacer" />
        <button className="qf-ac__apprbtn qf-ac__apprbtn--primary" onClick={submit} disabled={!complete || !enabled} data-testid="agent-chat-ask-submit">
          {p.submitLabel ?? (questions.length === 1 ? 'Answer' : 'Submit answers')}
        </button>
      </div>
    </div>
  )
}

export interface AskReviewPanelProps {
  items: { question: string; answer: string }[]
  incomplete: boolean
  live: boolean
  canWrite: boolean
  busy: boolean
  error: string | null
  onSubmit: () => void
  onCancel: () => void
  onTerminal: () => void
}

/** The review step after several questions ("Ready to submit your answers?"). */
export function AskReviewPanel(p: AskReviewPanelProps) {
  const ref = useRef<HTMLDivElement>(null)
  const enabled = p.canWrite && p.live && !p.busy
  useDockKeys(ref, enabled, (key) => {
    if (key === 'Enter' || key === '1') {
      p.onSubmit()
      return true
    }
    if (key === '2') {
      p.onCancel()
      return true
    }
    return false
  })
  return (
    <div ref={ref} className="qf-ac__appr qf-ac__appr--ask" role="dialog" aria-label="Review your answers" data-testid="agent-chat-ask-review">
      <div className="qf-ac__apprhead">
        <span className="qf-ac__appricon" aria-hidden>
          ?
        </span>
        <span className="qf-ac__apprtitle">Review your answers</span>
        <span className="qf-ac__apprspacer" />
        <button className="qf-ac__apprlink" onClick={p.onTerminal} title="Answer in the terminal">
          Terminal
        </button>
      </div>
      <ul className="qf-ac__askreview">
        {p.items.map((it, i) => (
          <li key={i}>
            <span className="qf-ac__askreviewq">{it.question}</span>
            <span className="qf-ac__askreviewa">{it.answer || 'not answered'}</span>
          </li>
        ))}
      </ul>
      <div className="qf-ac__apprfoot">
        {p.incomplete ? <span>You have not answered all questions.</span> : p.busy ? <span>Sending…</span> : <span><kbd>Enter</kbd> submit</span>}
        {p.error && <span className="qf-ac__apprerr">{p.error}</span>}
        <span className="qf-ac__apprspacer" />
        <button className="qf-ac__apprbtn" onClick={p.onCancel} disabled={!enabled} data-testid="agent-chat-ask-review-cancel">
          Cancel
        </button>
        <button className="qf-ac__apprbtn qf-ac__apprbtn--primary" onClick={p.onSubmit} disabled={!enabled} data-testid="agent-chat-ask-review-submit">
          Submit answers
        </button>
      </div>
    </div>
  )
}
