import { memo, useMemo, useState } from 'react'
import type { DiffHunk } from '../parse'
import { diffStats, highlightHunk, numberHunk, relPath, type DiffLine } from './diffLines'
import { highlightLines, languageFromPath } from './highlight'

/** Diffs longer than this many lines start collapsed. */
const COLLAPSED_LINES = 60
/** Above this many lines, diff lines are not syntax highlighted. */
const MAX_HIGHLIGHT_LINES = 3000

export interface DiffProps {
  hunks: DiffHunk[]
  /** File the diff is for (header + highlighting language). */
  path?: string
  cwd?: string
  /** Header label override (e.g. "New file"). */
  note?: string
}

/** A unified diff with file header, old/new line numbers, syntax highlighting and "show all". */
export const Diff = memo(function Diff({ hunks, path, cwd, note }: DiffProps) {
  const [all, setAll] = useState(false)
  const stats = useMemo(() => diffStats(hunks), [hunks])
  const lang = languageFromPath(path)
  const numbered = useMemo(() => {
    const hl = lang && stats.lines <= MAX_HIGHLIGHT_LINES ? (code: string) => highlightLines(code, lang) : null
    return hunks.map((h) => {
      const lines = numberHunk(h)
      return { h, lines, html: hl ? highlightHunk(lines, hl) : null }
    })
  }, [hunks, lang, stats.lines])
  const collapsed = !all && stats.lines > COLLAPSED_LINES + 10
  let budget = collapsed ? COLLAPSED_LINES : Infinity
  const numbers = hunks.some((h) => h.oldStart > 0 || h.newStart > 0)
  return (
    <div className="qf-ac__diff">
      {(path || note) && (
        <div className="qf-ac__diffhead">
          {path && (
            <span className="qf-ac__difffile" title={path}>
              {relPath(path, cwd)}
            </span>
          )}
          {note && <span className="qf-ac__diffnote">{note}</span>}
          <span className="qf-ac__diffstat">
            {stats.added > 0 && <span className="qf-ac__plus">+{stats.added}</span>}
            {stats.removed > 0 && <span className="qf-ac__minus">−{stats.removed}</span>}
          </span>
        </div>
      )}
      <div className={`qf-ac__diffbody${numbers ? '' : ' qf-ac__diffbody--nonum'}`}>
        {numbered.map(({ h, lines, html }, i) => {
          if (budget <= 0) return null
          const take = Math.min(lines.length, budget)
          budget -= take
          return (
            <div key={i} className="qf-ac__hunk">
              {i > 0 && <div className="qf-ac__hunkhead">{h.oldStart > 0 ? `@@ -${h.oldStart} +${h.newStart} @@` : '⋯'}</div>}
              {lines.slice(0, take).map((l, j) => (
                <Line key={j} l={l} html={html?.[j]} />
              ))}
            </div>
          )
        })}
      </div>
      {stats.lines > COLLAPSED_LINES + 10 && (
        <button className="qf-ac__more qf-ac__more--code" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${stats.lines.toLocaleString()} lines`}
        </button>
      )}
    </div>
  )
})

function Line({ l, html }: { l: DiffLine; html: string | undefined }) {
  const sign = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '
  return (
    <div className={`qf-ac__dl qf-ac__dl--${l.kind}`}>
      <span className="qf-ac__dn">{l.old ?? ''}</span>
      <span className="qf-ac__dn">{l.new ?? ''}</span>
      <span className="qf-ac__ds">{sign}</span>
      {html !== undefined ? <span className="qf-ac__dc hljs" dangerouslySetInnerHTML={{ __html: html || ' ' }} /> : <span className="qf-ac__dc">{l.text || ' '}</span>}
    </div>
  )
}
