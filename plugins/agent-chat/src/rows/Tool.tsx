import { useState } from 'react'
import { CodeBlock } from '@quadflow/ui'
import { toolSummary, type ChatItem, type DiffHunk, type ToolResult } from '../parse'
import { toolCards } from '../cards'
import { Diff } from './Diff'
import { Images } from './Images'

const RESULT_PREVIEW = 4000

export function Tool({ item, cwd }: { item: Extract<ChatItem, { kind: 'tool' }>; cwd: string }) {
  const Card = toolCards[item.name]
  if (Card) return <Card item={item} cwd={cwd} />
  return <ToolRow item={item} cwd={cwd} />
}

function ToolRow({ item, cwd }: { item: Extract<ChatItem, { kind: 'tool' }>; cwd: string }) {
  const [open, setOpen] = useState(false)
  const r = item.result
  const state = !r ? 'running' : r.isError ? 'error' : 'done'
  const summary = toolSummary(item.name, item.input, cwd)
  return (
    <div className={`qf-ac__tool qf-ac__tool--${state}`} data-kind="tool" data-tool={item.name}>
      <button className="qf-ac__toolhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="qf-ac__tooldot" aria-hidden />
        <span className="qf-ac__toolname">{item.name}</span>
        <span className="qf-ac__toolsum" title={summary}>
          {summary}
        </span>
        <span className="qf-ac__chev" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <ToolBody item={item} />}
      {/* Images a tool returned (screenshots) stay visible when collapsed. */}
      {!open && r && r.images.length > 0 && <Images urls={r.images} />}
    </div>
  )
}

function ToolBody({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  const r = item.result
  const input = item.input
  const editDiff = r?.patch ?? editFallback(item.name, input)
  return (
    <div className="qf-ac__toolbody">
      {(item.name === 'Bash' || item.name === 'PowerShell') && typeof input.command === 'string' ? (
        <CodeBlock code={input.command} language={item.name === 'Bash' ? 'bash' : 'powershell'} />
      ) : editDiff ? null : (
        <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
      )}
      {editDiff && <Diff hunks={editDiff} />}
      {r && !r.patch && <Result r={r} />}
      {!r && <p className="qf-ac__status">Running…</p>}
    </div>
  )
}

/** Before the result (with its patch) arrives: the Edit's old/new strings as a diff. */
function editFallback(name: string, input: Record<string, unknown>): DiffHunk[] | null {
  if (name !== 'Edit' || typeof input.old_string !== 'string' || typeof input.new_string !== 'string') return null
  const lines = [...input.old_string.split('\n').map((l) => `-${l}`), ...input.new_string.split('\n').map((l) => `+${l}`)]
  return [{ oldStart: 0, newStart: 0, lines }]
}

function Result({ r }: { r: ToolResult }) {
  const [all, setAll] = useState(false)
  const long = r.text.length > RESULT_PREVIEW
  const text = all || !long ? r.text : r.text.slice(0, RESULT_PREVIEW)
  return (
    <div className="qf-ac__result">
      {text && <pre className={`qf-ac__resulttext${r.isError ? ' qf-ac__resulttext--error' : ''}`}>{text}</pre>}
      {long && (
        <button className="qf-ac__more" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all (${r.text.length.toLocaleString()} characters)`}
        </button>
      )}
      {r.images.length > 0 && <Images urls={r.images} />}
    </div>
  )
}
