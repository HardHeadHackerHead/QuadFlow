/**
 * One report on its own screen (it replaces the main view in the tile, pane and flyout alike):
 * a header with Back, the file name and folder, its type, age and commits since, and the actions
 * (Re-run the skill that wrote it, Show in folder, Send findings to Issues); below it the Markdown
 * as a readable document with an outline, the SARIF findings, or an HTML report with its own
 * styling. A Markdown report with an HTML twin (same folder, same name) gets a "Styled | Text"
 * switch, Styled first. Esc goes back.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { FsStat, PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Badge, Button, Icon, Spinner } from '@quadflow/ui'
import { commitsSince, errorText } from './actions'
import { HtmlReport } from './HtmlReport'
import { formatBytes } from './htmlDoc'
import { MarkdownReport } from './MarkdownReport'
import {
  MAX_HTML_BYTES,
  TO_ISSUES_SKILL,
  htmlTwins,
  reportKind,
  rerunSkill,
  skillActive,
  skillLabel,
  splitPath,
  staleness,
  type ReportView,
} from './model'
import { SarifView } from './SarifView'
import { Empty } from './Section'

const KIND_LABEL = { markdown: 'Markdown', sarif: 'SARIF', html: 'HTML', other: 'File' } as const

/** The HTML version on screen: its path and size, and its text unless it is too large. */
interface HtmlDoc {
  path: string
  size: number
  text: string | null
}

export function ReportScreen({
  ctx,
  root,
  path,
  state,
  run,
  onBack,
  view,
  onView,
}: {
  ctx: PluginContext
  root: string
  path: string
  state: PluginAgentContextState | null
  /** Start a skill; `focus` overrides the tile's focus. */
  run(skill: string, focus?: string): void
  onBack(): void
  /** Styled or Text, for a Markdown report with an HTML version. */
  view: ReportView
  onView(view: ReportView): void
}) {
  const kind = reportKind(path)
  const { name, dir } = splitPath(path)
  // `undefined` while loading; `null` when the file is gone.
  const [stat, setStat] = useState<FsStat | null | undefined>(undefined)
  const [content, setContent] = useState<string | null>(null)
  const [html, setHtml] = useState<HtmlDoc | null>(null)
  const [commits, setCommits] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const readHtml = useCallback(
    async (p: string, size: number): Promise<HtmlDoc> => ({ path: p, size, text: size > MAX_HTML_BYTES ? null : await ctx.fs.readText(p, 'project') }),
    [ctx],
  )

  const load = useCallback(async () => {
    const s = await ctx.fs.stat(path, 'project').catch(() => null)
    setStat(s)
    setNow(Date.now())
    if (!s) return
    try {
      if (kind === 'html') {
        setHtml(await readHtml(path, s.size))
        setContent('')
      } else if (kind !== 'other') {
        setContent(await ctx.fs.readText(path, 'project'))
        let twin: HtmlDoc | null = null
        for (const p of htmlTwins(path)) {
          const t = await ctx.fs.stat(p, 'project').catch(() => null)
          if (t && t.kind === 'file') {
            twin = await readHtml(p, t.size)
            break
          }
        }
        setHtml(twin)
      }
    } catch (e) {
      setContent(null)
      ctx.log.warn(`reading ${path}:`, errorText(e))
      setStat(null)
      return
    }
    setCommits(await commitsSince(ctx, s.modifiedAt, root))
  }, [ctx, path, root, kind, readHtml])

  useEffect(() => {
    setStat(undefined)
    setContent(null)
    setHtml(null)
    setCommits(null)
    void load()
  }, [load])

  // Follow the file (and its HTML twin) when an agent rewrites it.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const watched = [path, ...htmlTwins(path)].map((p) => p.toLowerCase())
    const mine = (p: string) => {
      const n = p.replace(/\\/g, '/').toLowerCase()
      return watched.some((w) => n.endsWith(w))
    }
    const off = ctx.fs.watch('', 'project', (e) => {
      if (!e.paths.some(mine)) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void load(), 600)
    })
    return () => {
      off()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [ctx, path, load])

  // Esc goes back (the SARIF filter field clears itself first and stops the key).
  const screen = useRef<HTMLDivElement>(null)
  useEffect(() => {
    screen.current?.focus({ preventScroll: true })
  }, [path])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      onBack()
    }
  }

  const rerun = rerunSkill(state, path)
  const toIssues = skillActive(state, TO_ISSUES_SKILL)
  const reveal = () => void ctx.shell.revealInFileManager(html && (kind === 'html' || view === 'styled') ? html.path : path, 'project').catch(() => {})
  const paired = kind === 'markdown' && !!html
  // What the body shows: the HTML (a lone HTML report, or Styled), else the report's own kind.
  const showHtml = kind === 'html' || (paired && view === 'styled')
  const iconKind = showHtml ? 'html' : kind

  return (
    <div className="qf-snitch__screen" data-testid="snitch-report" data-report={path} data-view={paired ? view : undefined} ref={screen} tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="qf-snitch__rhead">
        <div className="qf-snitch__rhead-top">
          <Button size="sm" variant="ghost" leftIcon={<Icon name="chevron-left" />} onClick={onBack} title="Back to Snitch (Esc)" data-testid="snitch-report-back" className="qf-snitch__back">
            <span className="qf-snitch__btn-label">Back</span>
          </Button>
          <span className="qf-snitch__rhead-sep" aria-hidden="true" />
          <span className={`qf-snitch__rhead-icon qf-snitch__rhead-icon--${iconKind}`} aria-hidden="true">
            <Icon name="file" />
          </span>
          <div className="qf-snitch__rhead-text">
            <div className="qf-snitch__rhead-title">
              <h2 className="qf-snitch__rhead-name qf-snitch__mono" title={paired ? `${path}\n${html?.path}` : path}>
                {name}
              </h2>
              <Badge tone={kind === 'sarif' ? 'secondary' : 'neutral'}>{KIND_LABEL[kind]}</Badge>
              {paired && <Badge tone="neutral">HTML</Badge>}
            </div>
            <div className="qf-snitch__rhead-meta">
              {dir && (
                <span className="qf-snitch__rhead-dir qf-snitch__mono" title={dir}>
                  <bdi>{dir}</bdi>
                </span>
              )}
              {stat && (
                <span className="qf-snitch__rhead-age" title={`Written ${new Date(stat.modifiedAt).toLocaleString()}`} data-testid="snitch-report-age">
                  {staleness(stat.modifiedAt, now, commits)}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="qf-snitch__rhead-actions">
          {paired && (
            <div className="qf-snitch__seg" role="group" aria-label="View" data-testid="snitch-report-view">
              {(['styled', 'text'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`qf-snitch__seg-btn${view === v ? ' qf-snitch__seg-btn--on' : ''}`}
                  aria-pressed={view === v}
                  onClick={() => onView(v)}
                  title={v === 'styled' ? `The HTML report with its own styling (${html?.path})` : `The Markdown text (${path})`}
                  data-view={v}
                >
                  {v === 'styled' ? 'Styled' : 'Text'}
                </button>
              ))}
            </div>
          )}
          {rerun && (
            <Button size="xs" variant="outline" leftIcon={<Icon name="refresh" />} title={`Run ${skillLabel(rerun)} again (/${rerun})`} onClick={() => run(rerun)} data-rerun={rerun}>
              <span className="qf-snitch__btn-label">Re-run</span>
            </Button>
          )}
          <Button size="xs" variant="ghost" leftIcon={<Icon name="folder" />} title="Show in folder" onClick={reveal}>
            <span className="qf-snitch__btn-label">Show in folder</span>
          </Button>
          {toIssues && kind !== 'other' && (
            <Button
              size="xs"
              variant="primary"
              leftIcon={<Icon name="issues" />}
              title={`File the findings of ${name} as QuadFlow issues (/${TO_ISSUES_SKILL} ${path})`}
              onClick={() => run(TO_ISSUES_SKILL, path)}
              data-testid="snitch-report-to-issues"
            >
              <span className="qf-snitch__btn-label">Send findings to Issues</span>
            </Button>
          )}
        </div>
      </header>

      {stat === undefined || (stat && kind !== 'other' && content === null) ? (
        <div className="qf-snitch__screen-center">
          <Spinner size="sm" />
        </div>
      ) : stat === null ? (
        <div className="qf-snitch__screen-pad">
          <Empty icon="file">This report is no longer in the project (it was moved or deleted).</Empty>
        </div>
      ) : kind === 'other' ? (
        <div className="qf-snitch__screen-pad">
          <Empty icon="file">Snitch shows Markdown, HTML and SARIF reports. Open this file with Show in folder.</Empty>
        </div>
      ) : showHtml && html ? (
        html.text === null ? (
          <div className="qf-snitch__screen-pad" data-testid="snitch-html-too-large">
            <Empty icon="file">
              {splitPath(html.path).name} is {formatBytes(html.size)}, too large to show here; open it in your browser from its folder.{paired ? ' Text shows the Markdown version.' : ''}{' '}
              <Button size="xs" variant="outline" leftIcon={<Icon name="folder" />} onClick={reveal} title="Show the HTML file in its folder">
                Show in folder
              </Button>
            </Empty>
          </div>
        ) : (
          <HtmlReport ctx={ctx} html={html.text} title={splitPath(html.path).name} onShowInFolder={reveal} />
        )
      ) : kind === 'sarif' ? (
        <SarifView ctx={ctx} text={content ?? ''} projectRoot={root} />
      ) : (
        <MarkdownReport ctx={ctx} text={content ?? ''} />
      )}
    </div>
  )
}
