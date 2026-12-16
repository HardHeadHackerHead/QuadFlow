/**
 * An approval prompt from the terminal screen as a designed card: what the agent wants (command,
 * file with a diff preview, URL, MCP tool), one button per option with its key, and for "No, and
 * tell …" / "Tell Claude what to change" an inline field whose text goes to the agent. Used for
 * tool permissions and for the plan approval (ExitPlanMode).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PermissionPrompt } from '../interaction/prompt'
import { Diff } from '../rows/Diff'
import { inputHunks, relPath } from '../rows/diffLines'
import { Markdown } from '../rows/Markdown'
import { cleanLabel, denyIndex, optionRole, type OptionRole, type PromptSubject } from './options'
import type { PermissionChoice } from './keys'
import type { ToolItem } from './pending'
import { useDockKeys } from './useDockKeys'

export interface PermissionPanelProps {
  prompt: PermissionPrompt
  subject: PromptSubject
  /** The pending tool call the prompt is about (transcript), if known. */
  item: ToolItem | null
  cwd?: string
  /** Agent name for the feedback placeholder ("Claude", "Codex"). */
  agentName: string
  busy: boolean
  error: string | null
  onChoose: (c: PermissionChoice) => void
  onTerminal: () => void
}

const ICON: Record<string, string> = {
  command: '$',
  edit: '✎',
  create: '+',
  read: '◱',
  fetch: '↗',
  search: '⌕',
  mcp: '⚙',
  plan: '☰',
  network: '⇄',
  agent: '◆',
  tool: '⚙',
  dialog: '?',
}

const ROLE_CLASS: Record<OptionRole, string> = {
  allow: 'allow',
  allowAlways: 'always',
  deny: 'deny',
  denyFeedback: 'deny',
  text: 'text',
}

export function PermissionPanel(p: PermissionPanelProps) {
  const { prompt, subject, item, cwd } = p
  const ref = useRef<HTMLDivElement>(null)
  const roles = useMemo(() => prompt.options.map((o) => optionRole(o.label)), [prompt])
  const [field, setField] = useState<number | null>(null)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)

  // A different prompt: close the field.
  useEffect(() => {
    setField(null)
    setText('')
  }, [prompt.signature])
  useEffect(() => {
    if (field !== null) input.current?.focus()
  }, [field])

  const pick = (i: number) => {
    if (p.busy) return
    const role = roles[i]
    if (role === 'denyFeedback' || role === 'text') {
      setField(i)
      return
    }
    p.onChoose({ index: i })
  }
  const submitField = () => {
    if (field === null || p.busy) return
    const role = roles[field]
    // An empty text option does nothing in the TUI; an empty "No, and tell…" is a plain No.
    if (role === 'text' && text.trim() === '') return
    p.onChoose({ index: field, feedback: text })
  }
  const deny = denyIndex(prompt.options.map((o) => o.label))

  useDockKeys(ref, !p.busy, (key) => {
    if (/^[1-9]$/.test(key)) {
      const i = Number(key) - 1
      if (i < prompt.options.length) {
        pick(i)
        return true
      }
      return false
    }
    if (key === 'Escape') {
      if (field !== null) {
        setField(null)
        return true
      }
      if (deny >= 0) {
        p.onChoose({ index: deny })
        return true
      }
    }
    return false
  })

  const hunks = useMemo(() => (item ? inputHunks(item.name, item.input) : null), [item])
  const plan = subject.kind === 'plan' && item && typeof item.input.plan === 'string' ? item.input.plan : null
  const screenDetail = prompt.detail.filter((l) => l.trim() !== '')
  const target = subject.target && (subject.kind === 'edit' || subject.kind === 'create' || subject.kind === 'read') ? relPath(subject.target, cwd) : subject.target
  const fieldRole = field === null ? null : roles[field]

  return (
    <div ref={ref} className={`qf-ac__appr qf-ac__appr--${subject.kind}`} role="alertdialog" aria-label={prompt.question ? `${subject.title}: ${prompt.question}` : subject.title} data-testid="agent-chat-permission">
      <div className="qf-ac__apprhead">
        <span className="qf-ac__appricon" aria-hidden>
          {ICON[subject.kind] ?? '⚙'}
        </span>
        <span className="qf-ac__apprtitle">{subject.title}</span>
        {prompt.title && prompt.title !== subject.title && <span className="qf-ac__apprsub">{prompt.title}</span>}
        <span className="qf-ac__apprspacer" />
        <button className="qf-ac__apprlink" onClick={p.onTerminal} title="Show the terminal" data-testid="agent-chat-approval-terminal">
          Terminal
        </button>
      </div>

      {subject.kind === 'command' && target ? (
        <pre className="qf-ac__apprcmd">
          <code>{target}</code>
        </pre>
      ) : target ? (
        <div className="qf-ac__apprtarget" title={subject.target ?? undefined}>
          {target}
        </div>
      ) : null}
      {subject.note && <div className="qf-ac__apprnote">{subject.note}</div>}
      {hunks && hunks.length > 0 && (
        <div className="qf-ac__apprdiff">
          <Diff hunks={hunks} path={typeof item?.input.file_path === 'string' ? item.input.file_path : undefined} cwd={cwd} note={item?.name === 'Write' ? 'New content' : undefined} />
        </div>
      )}
      {plan && (
        <div className="qf-ac__apprplan">
          <Markdown text={plan} />
        </div>
      )}
      {!item &&
        screenDetail.length > 0 &&
        (prompt.form === 'dialog' ? (
          screenDetail.map((para, i) => (
            <p key={i} className={i === 0 ? 'qf-ac__apprlead' : 'qf-ac__apprnote'}>
              {para}
            </p>
          ))
        ) : (
          <pre className="qf-ac__apprdetail">{screenDetail.join('\n')}</pre>
        ))}

      {prompt.question && <div className="qf-ac__apprq">{prompt.question}</div>}
      <div className="qf-ac__appropts" role="group">
        {prompt.options.map((o, i) => (
          <button
            key={o.key}
            className={`qf-ac__appropt qf-ac__appropt--${ROLE_CLASS[roles[i]]}${field === i ? ' qf-ac__appropt--open' : ''}`}
            onClick={() => pick(i)}
            disabled={p.busy}
            data-testid={`agent-chat-permission-${o.key}`}
          >
            <kbd className="qf-ac__apprkey">{o.key}</kbd>
            <span className="qf-ac__apprlabel">{cleanLabel(o.label)}</span>
            {(roles[i] === 'denyFeedback' || roles[i] === 'text') && (
              <span className="qf-ac__apprmore" aria-hidden>
                …
              </span>
            )}
          </button>
        ))}
      </div>

      {field !== null && (
        <div className="qf-ac__apprfield">
          <textarea
            ref={input}
            rows={2}
            value={text}
            placeholder={fieldRole === 'text' ? `Tell ${p.agentName} what to change` : `Tell ${p.agentName} what to do differently (optional)`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submitField()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setField(null)
              }
            }}
            data-testid="agent-chat-permission-feedback"
          />
          <div className="qf-ac__apprfieldbar">
            <button className="qf-ac__apprbtn" onClick={() => setField(null)}>
              Cancel
            </button>
            <button className="qf-ac__apprbtn qf-ac__apprbtn--primary" onClick={submitField} disabled={p.busy || (fieldRole === 'text' && text.trim() === '')} data-testid="agent-chat-permission-send">
              {fieldRole === 'text' ? 'Send' : text.trim() ? 'Deny & send' : 'Deny'}
            </button>
          </div>
        </div>
      )}

      <div className="qf-ac__apprfoot">
        {p.busy ? (
          <span>Answering…</span>
        ) : (
          <span>
            <kbd>1</kbd>–<kbd>{prompt.options.length}</kbd> choose{deny >= 0 && <> · <kbd>Esc</kbd> {prompt.form === 'dialog' ? 'cancel' : 'deny'}</>}
          </span>
        )}
        {p.error && <span className="qf-ac__apprerr">{p.error}</span>}
      </div>
    </div>
  )
}
