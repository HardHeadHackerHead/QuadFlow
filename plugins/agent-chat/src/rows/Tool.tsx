import { memo, useState, type ReactNode } from 'react'
import { toolSummary, type ToolResult } from '../parse'
import { toolCards } from '../cards'
import { Code } from './Code'
import { Diff } from './Diff'
import { diffStats, inputHunks, relPath } from './diffLines'
import type { ToolItem } from './group'
import { Images } from './Images'
import { stripLineNumbers } from './toolData'
import { HtmlCard } from '../show/HtmlCard'
import { isShowTool } from '../show/detect.ts'
import { useRevealed } from './reveal'
import { DEFAULT_SHELL_TIMEOUT_MS, formatLimit, shellTiming, stillTicking } from './toolTime'
import { useNow } from '../subagents/context'
import { formatElapsed } from '../subagents/model'

/** A tool call: a shown page, its card when one is registered, else the generic collapsible row. */
export const Tool = memo(function Tool({ item, cwd }: { item: ToolItem; cwd: string }) {
  // `quadflow show <page.html>`: the page inline instead of the shell call.
  if (isShowTool(item)) return <HtmlCard item={item} cwd={cwd} />
  const Card = toolCards[item.name]
  if (Card) return <Card item={item} cwd={cwd} />
  return <ToolRow item={item} cwd={cwd} />
})

export function toolState(item: ToolItem): 'running' | 'error' | 'done' {
  return !item.result ? 'running' : item.result.isError ? 'error' : 'done'
}

/** `mcp__server__tool` → `server · tool`. */
export function toolLabel(name: string): string {
  if (!name.startsWith('mcp__')) return name
  const [, server = '', ...rest] = name.split('__')
  return `${server.replace(/^claude_ai_/, '')} · ${rest.join('__')}`
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write'])

/** Shared frame of tool rows and cards: status dot, name, summary, chevron, body when open. */
export function ToolFrame(p: {
  item: ToolItem
  summary: ReactNode
  title?: string
  extra?: ReactNode
  open: boolean
  onToggle: () => void
  children?: ReactNode
  /** Shown below the head whether open or not (e.g. images). */
  after?: ReactNode
  className?: string
}) {
  const { item } = p
  return (
    <div className={`qf-ac__tool qf-ac__tool--${toolState(item)}${p.className ? ` ${p.className}` : ''}`} data-kind="tool" data-tool={item.name}>
      <button className="qf-ac__toolhead" onClick={p.onToggle} aria-expanded={p.open}>
        <span className="qf-ac__tooldot" aria-hidden />
        <span className="qf-ac__toolname">{toolLabel(item.name)}</span>
        <span className="qf-ac__toolsum" title={p.title}>
          {p.summary}
        </span>
        {p.extra}
        <span className="qf-ac__chev" aria-hidden>
          {p.open ? '▾' : '▸'}
        </span>
      </button>
      {p.open && p.children}
      {p.after}
    </div>
  )
}

function ToolRow({ item, cwd }: { item: ToolItem; cwd: string }) {
  const revealed = useRevealed(item.id)
  const [own, setOpen] = useState(false)
  const open = own || revealed
  const r = item.result
  const summary = toolSummary(item.name, item.input, cwd)
  const hunks = EDIT_TOOLS.has(item.name) ? (r?.patch ?? inputHunks(item.name, item.input)) : null
  const stats = hunks ? diffStats(hunks) : null
  return (
    <ToolFrame
      item={item}
      summary={summary}
      title={summary}
      open={open}
      onToggle={() => setOpen(!open)}
      // Images a tool returned (screenshots) stay visible when collapsed.
      after={!open && r && r.images.length > 0 ? <Images urls={r.images} /> : null}
      extra={
        stats && (stats.added || stats.removed) ? (
          <span className="qf-ac__diffstat">
            {stats.added > 0 && <span className="qf-ac__plus">+{stats.added}</span>}
            {stats.removed > 0 && <span className="qf-ac__minus">−{stats.removed}</span>}
          </span>
        ) : (
          <ShellTimer item={item} />
        )
      }
    >
      <ToolBody item={item} cwd={cwd} />
    </ToolFrame>
  )
}

/**
 * A shell command's clock: while it runs, the time so far and the timeout it set ("1m 05s / 10m",
 * amber near the limit); once done, the timeout it had set ("⏱ 10m"). Also on a collapsed group's
 * head while its current step is a command.
 */
export function ShellTimer({ item }: { item: ToolItem }) {
  const t = shellTiming(item)
  const running = !item.result
  const ticking = !!t && running && stillTicking(t, Date.now())
  const now = useNow(ticking)
  if (!t) return null
  const limit = t.timeoutMs
  if (!running || t.startedAt === null || !stillTicking(t, now)) {
    if (limit === null) return null
    return (
      <span className="qf-ac__tooltimer qf-ac__tooltimer--set" title={`Timeout: ${formatLimit(limit)}`}>
        ⏱ {formatLimit(limit)}
      </span>
    )
  }
  const elapsed = Math.max(0, now - t.startedAt)
  const near = limit !== null && elapsed >= limit * 0.8
  return (
    <span
      className={`qf-ac__tooltimer${near ? ' qf-ac__tooltimer--near' : ''}`}
      title={limit !== null ? `Running for ${formatElapsed(elapsed)} · times out after ${formatLimit(limit)}` : `Running for ${formatElapsed(elapsed)} (default timeout ${formatLimit(DEFAULT_SHELL_TIMEOUT_MS)})`}
    >
      ⏱ {formatElapsed(elapsed)}
      {limit !== null && <span className="qf-ac__tooltimerlimit"> / {formatLimit(limit)}</span>}
    </span>
  )
}

/** The expanded body of a generic tool row. */
export function ToolBody({ item, cwd }: { item: ToolItem; cwd: string }) {
  const r = item.result
  const input = item.input
  const path = typeof input.file_path === 'string' ? input.file_path : undefined
  let body: ReactNode
  if ((item.name === 'Bash' || item.name === 'PowerShell') && typeof input.command === 'string') {
    body = (
      <>
        <Code code={input.command} language={item.name === 'Bash' ? 'bash' : 'powershell'} maxLines={20} />
        {r && <Result r={r} />}
      </>
    )
  } else if (EDIT_TOOLS.has(item.name)) {
    const hunks = r?.patch ?? inputHunks(item.name, input)
    const isNew = item.name === 'Write' && (r?.patch?.[0]?.oldStart ?? 0) === 0
    body = (
      <>
        {hunks ? <Diff hunks={hunks} path={path} cwd={cwd} note={isNew && r?.patch ? 'new file' : undefined} /> : <Code code={JSON.stringify(input, null, 2)} language="json" />}
        {r && (r.isError || !r.patch) && <Result r={r} quiet={!r.isError} />}
      </>
    )
  } else if (item.name === 'Read' && r && !r.isError) {
    const stripped = stripLineNumbers(r.text)
    body = stripped ? (
      <Code code={stripped.code} language={langOf(path)} label={path ? relPath(path, cwd) : ''} startLine={stripped.start} maxLines={30} />
    ) : (
      <Result r={r} />
    )
  } else {
    body = (
      <>
        {Object.keys(input).length > 0 && <Code code={JSON.stringify(input, null, 2)} language="json" label="input" maxLines={20} />}
        {r && <Result r={r} />}
      </>
    )
  }
  return (
    <div className="qf-ac__toolbody">
      {body}
      {!r && <p className="qf-ac__status">Running…</p>}
    </div>
  )
}

function langOf(path: string | undefined): string | undefined {
  if (!path) return undefined
  const base = path.replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1) : base.toLowerCase() === 'dockerfile' ? 'dockerfile' : undefined
}

/** A tool's text output (and images). */
export function Result({ r, quiet }: { r: ToolResult; quiet?: boolean }) {
  return (
    <div className="qf-ac__result">
      {r.text.trim() && <Code code={r.text} label={r.isError ? 'error' : 'output'} maxLines={quiet ? 6 : 30} tone={r.isError ? 'error' : 'muted'} />}
      {r.images.length > 0 && <Images urls={r.images} />}
    </div>
  )
}
