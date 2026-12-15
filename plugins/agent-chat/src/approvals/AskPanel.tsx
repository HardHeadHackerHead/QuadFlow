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
}

export function AskPanel(p: AskPanelProps) {
  // Keyed by the call: the transcript may hand over a new item object for the same call.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => parseAskInput(p.item.input), [p.item.toolUseId])
  const [answers, setAnswers] = useState<AskAnswer[]>(() => emptyAnswers(questions))
  const [focusQ, setFocusQ] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setAnswers(emptyAnswers(questions))
    setFocusQ(0)
  }, [questions])

  const set = (qi: number, a: AskAnswer) => setAnswers((cur) => cur.map((x, i) => (i === qi ? a : x)))
  const choose = (qi: number, oi: number) => {
    const q = questions[qi]
    const next = pick(q, answers[qi], oi)
    set(qi, next)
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
      else if (i === q.options.length) choose(focusQ, -1)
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
        <span className="qf-ac__apprspacer" />
        <button className="qf-ac__apprlink" onClick={p.onTerminal} title="Answer in the terminal">
          Terminal
        </button>
      </div>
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
                <input
                  className="qf-ac__askother"
                  type="text"
                  value={a.other ?? ''}
                  placeholder="Other…"
                  disabled={p.busy}
                  onChange={(e) => set(qi, q.multiSelect ? { ...a, other: e.target.value } : { picked: [], other: e.target.value })}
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
            </div>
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
          {questions.length === 1 ? 'Answer' : 'Submit answers'}
        </button>
      </div>
    </div>
  )
}
