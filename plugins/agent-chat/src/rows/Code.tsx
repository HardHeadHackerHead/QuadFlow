import { memo, useMemo, useRef, useState, type ReactNode } from 'react'
import { escapeHtml, highlight, highlightLines, resolveLanguage } from './highlight'
import { CopyButton } from './CopyButton'
import { useClipTinyOverflow } from './clipTiny'

export interface CodeProps {
  code: string
  /** Fence / tool language (`ts`, `bash`, …); unknown languages are shown plain. */
  language?: string | null
  /** Header text (defaults to the language). */
  label?: string
  /** Show line numbers starting here. */
  startLine?: number
  /** Collapse to this many lines with "Show all" (default 40; 0 = never). */
  maxLines?: number
  copyable?: boolean
  tone?: 'normal' | 'error' | 'muted'
  /** Extra controls in the header, before Copy (e.g. Run). */
  actions?: ReactNode
}

/** A code block: syntax highlighted (highlight.js, theme from `--qf-term-*`), copy, collapse. */
export const Code = memo(function Code({ code, language, label, startLine, maxLines = 40, copyable = true, tone = 'normal', actions }: CodeProps) {
  const [all, setAll] = useState(false)
  const lineCount = useMemo(() => countLines(code), [code])
  const collapsed = !all && maxLines > 0 && lineCount > maxLines + 5
  const shown = useMemo(() => (collapsed ? firstLines(code, maxLines) : code), [code, collapsed, maxLines])
  const lang = resolveLanguage(language)
  const html = useMemo(() => {
    if (startLine !== undefined) return null
    return lang ? highlight(shown, lang) : null
  }, [shown, lang, startLine])
  const lines = useMemo(() => (startLine !== undefined ? highlightLines(shown, lang) : null), [shown, lang, startLine])
  const head = label ?? language ?? ''
  const pre = useRef<HTMLPreElement>(null)
  useClipTinyOverflow(pre, [html, lines, shown])
  return (
    <div className={`qf-ac__code qf-ac__code--${tone}`}>
      {(head || copyable || actions) && (
        <div className="qf-ac__codehead">
          <span className="qf-ac__codelang">{head}</span>
          {actions}
          {copyable && <CopyButton text={code} />}
        </div>
      )}
      {lines ? (
        <pre className="qf-ac__pre qf-ac__pre--numbered" ref={pre}>
          <code className="hljs">
            {lines.map((l, i) => (
              <span key={i} className="qf-ac__cl">
                <span className="qf-ac__ln">{startLine! + i}</span>
                <span className="qf-ac__lc" dangerouslySetInnerHTML={{ __html: l || ' ' }} />
              </span>
            ))}
          </code>
        </pre>
      ) : (
        <pre className="qf-ac__pre" ref={pre}>
          <code className="hljs" dangerouslySetInnerHTML={{ __html: html ?? escapeHtml(shown) }} />
        </pre>
      )}
      {maxLines > 0 && lineCount > maxLines + 5 && (
        <button className="qf-ac__more qf-ac__more--code" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${lineCount.toLocaleString()} lines`}
        </button>
      )}
    </div>
  )
})

function countLines(s: string): number {
  let n = 1
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++
  return n
}

function firstLines(s: string, n: number): string {
  let i = -1
  for (let k = 0; k < n; k++) {
    i = s.indexOf('\n', i + 1)
    if (i < 0) return s
  }
  return s.slice(0, i)
}
