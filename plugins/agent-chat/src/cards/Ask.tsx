import { memo, useMemo, useState } from 'react'
import { matchAnswer, parseAnswers, parseQuestions } from '../rows/toolData'
import type { ToolCardProps } from './index'

/**
 * AskUserQuestion. Answered: each question with the answer given, and a toggle that shows every
 * option (the chosen ones highlighted). Not answered yet / rejected: all options.
 */
export const AskCard = memo(function AskCard({ item }: ToolCardProps) {
  const questions = useMemo(() => parseQuestions(item.input), [item.input])
  const r = item.result
  const answers = useMemo(() => (r && !r.isError ? parseAnswers(r.text, questions) : new Map<string, string>()), [r, questions])
  const state = !r ? 'Waiting for your answer' : r.isError ? 'Not answered' : 'Answered'
  const answered = !!r && !r.isError
  const [showAll, setShowAll] = useState(false)
  const compact = answered && !showAll
  return (
    <div className="qf-ac__card qf-ac__card--ask" data-kind="tool" data-tool={item.name}>
      <div className="qf-ac__cardhead">
        <span className="qf-ac__cardtitle">{questions.length === 1 ? 'Question' : `${questions.length} questions`}</span>
        <span className={`qf-ac__badge qf-ac__badge--${!r ? 'pending' : r.isError ? 'rejected' : 'approved'}`}>{state}</span>
      </div>
      <div className="qf-ac__cardbody">
        {questions.map((q, i) => {
          const answer = answers.get(q.question)
          const { picked, other } = answer !== undefined ? matchAnswer(answer, q.options) : { picked: new Set<string>(), other: null }
          const chosen = [...q.options.filter((o) => picked.has(o.label)).map((o) => o.label), ...(other ? [other] : [])]
          return (
            <div key={i} className="qf-ac__question">
              <div className="qf-ac__qtext">
                {q.header && <span className="qf-ac__qheader">{q.header}</span>}
                {q.question}
                {q.multiSelect && <span className="qf-ac__qmulti"> (multiple)</span>}
              </div>
              {compact ? (
                <div className="qf-ac__qanswer" data-testid="agent-chat-ask-answer">
                  {chosen.length ? chosen.join(', ') : answer?.trim() || 'No answer'}
                </div>
              ) : (
              <ul className="qf-ac__options">
                {q.options.map((o, j) => (
                  <li key={j} className={`qf-ac__option${picked.has(o.label) ? ' qf-ac__option--picked' : ''}`}>
                    <span className="qf-ac__optlabel">
                      {picked.has(o.label) ? '✓ ' : ''}
                      {o.label}
                    </span>
                    {o.description && <span className="qf-ac__optdesc">{o.description}</span>}
                  </li>
                ))}
                {other && (
                  <li className="qf-ac__option qf-ac__option--picked">
                    <span className="qf-ac__optlabel">✓ {other}</span>
                    <span className="qf-ac__optdesc">your answer</span>
                  </li>
                )}
              </ul>
              )}
            </div>
          )
        })}
        {answered && (
          <button className="qf-ac__qtoggle" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} data-testid="agent-chat-ask-toggle">
            <span className={`qf-ac__chev${showAll ? ' qf-ac__chev--open' : ''}`} aria-hidden>
              ›
            </span>
            {showAll ? 'Hide options' : 'Show all options'}
          </button>
        )}
        {r?.isError && r.text.trim() && <p className="qf-ac__cardnote">{r.text.trim().split('\n')[0]}</p>}
        {!r && <p className="qf-ac__cardnote">Answer in the question card above the message box, or in the terminal.</p>}
      </div>
    </div>
  )
})
