/**
 * A Markdown report as a document: a centered reading column and, when the tile is wide, an
 * "On this page" outline of its headings that scrolls to a section and follows the reading
 * position. Snitch's Markdown format is not parsed: the outline comes from the rendered headings.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Markdown } from '@quadflow/ui'
import { openUrl } from './Credit'

interface Heading {
  level: number
  text: string
  el: HTMLElement
}

const OFFSET = 12

export function MarkdownReport({ ctx, text }: { ctx: PluginContext; text: string }) {
  const scroller = useRef<HTMLDivElement>(null)
  const doc = useRef<HTMLElement>(null)
  const [headings, setHeadings] = useState<Heading[]>([])
  const [active, setActive] = useState(0)

  useLayoutEffect(() => {
    const els = [...(doc.current?.querySelectorAll<HTMLElement>('h1, h2, h3') ?? [])]
    setHeadings(els.map((el) => ({ level: Number(el.tagName.slice(1)), text: el.textContent?.trim() ?? '', el })).filter((h) => h.text))
  }, [text])

  // Indent from the document's top level: a single h1 (the title) does not push everything in.
  const levels = headings.map((h) => h.level)
  const minLevel = levels.length ? Math.min(...levels) : 1
  const deeper = levels.filter((l) => l > minLevel)
  const top = levels.filter((l) => l === minLevel).length === 1 && deeper.length ? Math.min(...deeper) : minLevel

  const topOf = (el: HTMLElement) => {
    const s = scroller.current
    return s ? el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop : 0
  }

  const onScroll = useCallback(() => {
    const s = scroller.current
    if (!s || headings.length === 0) return
    const y = s.scrollTop + OFFSET * 4
    let i = 0
    for (let k = 0; k < headings.length; k++) if (topOf(headings[k].el) <= y) i = k
    if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) i = headings.length - 1
    setActive(i)
  }, [headings])
  useEffect(onScroll, [onScroll])

  const go = (h: Heading) => {
    scroller.current?.scrollTo({ top: Math.max(0, topOf(h.el) - OFFSET), behavior: 'smooth' })
  }

  // Links open in the browser instead of navigating the tile.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    const href = a?.getAttribute('href')
    if (!a || !href) return
    e.preventDefault()
    if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1)).toLowerCase()
      const h = headings.find((x) => slug(x.text) === id)
      if (h) go(h)
    } else if (/^https?:\/\//i.test(href)) openUrl(ctx, href)
  }

  const outline = headings.length >= 2
  return (
    <div className={`qf-snitch__mdscreen${outline ? ' qf-snitch__mdscreen--outline' : ''}`}>
      <div className="qf-snitch__mdscroll" ref={scroller} onScroll={onScroll}>
        <article className="qf-snitch__doc" ref={doc} onClick={onClick} data-testid="snitch-report-doc">
          <Markdown>{text}</Markdown>
        </article>
      </div>
      {outline && (
        <nav className="qf-snitch__toc" aria-label="On this page" data-testid="snitch-report-outline">
          <div className="qf-snitch__h qf-snitch__toc-title">On this page</div>
          <ul>
            {headings.map((h, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`qf-snitch__toc-item${i === active ? ' qf-snitch__toc-item--on' : ''}`}
                  style={{ paddingLeft: 10 + Math.max(0, h.level - top) * 12 }}
                  onClick={() => go(h)}
                  title={h.text}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  )
}

/** GitHub-style heading anchor (`#2-findings`), for in-document links. */
function slug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
}
