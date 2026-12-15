/**
 * Markdown for chat messages: GFM like `@quadflow/ui`'s `Markdown` (raw HTML skipped, links open
 * externally), but fenced code goes through `Code` (syntax highlighting, copy, collapse). Styled
 * by `.qf-ac__md` in rows.css.
 */
import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Code } from './Code'

const remarkPlugins = [remarkGfm]

const components: Components = {
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  code: ({ className, children }) => {
    const lang = /language-([\w+#.-]+)/.exec(className ?? '')?.[1]
    const text = String(children ?? '')
    if (lang || text.includes('\n')) return <Code code={text.replace(/\n$/, '')} language={lang} maxLines={60} />
    return <code className="qf-ac__icode">{children}</code>
  },
  pre: ({ children }) => <>{children}</>,
  table: ({ children }) => (
    <div className="qf-ac__tablewrap">
      <table>{children}</table>
    </div>
  ),
  input: ({ checked, type }) => (type === 'checkbox' ? <input type="checkbox" checked={!!checked} readOnly /> : null),
}

export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`qf-ac__md${className ? ` ${className}` : ''}`}>
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  )
})
