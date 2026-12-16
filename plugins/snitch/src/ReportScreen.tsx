/**
 * One report on its own screen (it replaces the main view in the tile, pane and flyout alike):
 * a header with Back, the file name and folder, its type, age and commits since, and the actions
 * (Re-run the skill that wrote it, Show in folder, Send findings to Issues); below it the Markdown
 * as a readable document with an outline, or the SARIF findings. Esc goes back.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { FsStat, PluginAgentContextState, PluginContext } from '@quadflow/plugin-api'
import { Badge, Button, Icon, Spinner } from '@quadflow/ui'
import { commitsSince, errorText } from './actions'
import { MarkdownReport } from './MarkdownReport'
import { TO_ISSUES_SKILL, reportKind, rerunSkill, skillActive, skillLabel, splitPath, staleness } from './model'
import { SarifView } from './SarifView'
import { Empty } from './Section'

const KIND_LABEL = { markdown: 'Markdown', sarif: 'SARIF', other: 'File' } as const

export function ReportScreen({
  ctx,
  root,
  path,
  state,
  run,
  onBack,
}: {
  ctx: PluginContext
  root: string
  path: string
  state: PluginAgentContextState | null
  /** Start a skill; `focus` overrides the tile's focus. */
  run(skill: string, focus?: string): void
  onBack(): void
}) {
  const kind = reportKind(path)
  const { name, dir } = splitPath(path)
  // `undefined` while loading; `null` when the file is gone.
  const [stat, setStat] = useState<FsStat | null | undefined>(undefined)
  const [content, setContent] = useState<string | null>(null)
  const [commits, setCommits] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async () => {
    const s = await ctx.fs.stat(path, 'project').catch(() => null)
    setStat(s)
    setNow(Date.now())
    if (!s) return
    if (kind !== 'other') {
      try {
        setContent(await ctx.fs.readText(path, 'project'))
      } catch (e) {
        setContent(null)
        ctx.log.warn(`reading ${path}:`, errorText(e))
        setStat(null)
        return
      }
    }
    setCommits(await commitsSince(ctx, s.modifiedAt, root))
  }, [ctx, path, root, kind])

  useEffect(() => {
    setStat(undefined)
    setContent(null)
    setCommits(null)
    void load()
  }, [load])

  // Follow the file when an agent rewrites it.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const mine = (p: string) => p.replace(/\\/g, '/').toLowerCase().endsWith(path.toLowerCase())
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

  return (
    <div className="qf-snitch__screen" data-testid="snitch-report" data-report={path} ref={screen} tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="qf-snitch__rhead">
        <div className="qf-snitch__rhead-top">
          <Button size="sm" variant="ghost" leftIcon={<Icon name="chevron-left" />} onClick={onBack} title="Back to Snitch (Esc)" data-testid="snitch-report-back" className="qf-snitch__back">
            <span className="qf-snitch__btn-label">Back</span>
          </Button>
          <span className="qf-snitch__rhead-sep" aria-hidden="true" />
          <span className={`qf-snitch__rhead-icon qf-snitch__rhead-icon--${kind}`} aria-hidden="true">
            <Icon name="file" />
          </span>
          <div className="qf-snitch__rhead-text">
            <div className="qf-snitch__rhead-title">
              <h2 className="qf-snitch__rhead-name qf-snitch__mono" title={path}>
                {name}
              </h2>
              <Badge tone={kind === 'sarif' ? 'secondary' : 'neutral'}>{KIND_LABEL[kind]}</Badge>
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
          {rerun && (
            <Button size="xs" variant="outline" leftIcon={<Icon name="refresh" />} title={`Run ${skillLabel(rerun)} again (/${rerun})`} onClick={() => run(rerun)} data-rerun={rerun}>
              <span className="qf-snitch__btn-label">Re-run</span>
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            leftIcon={<Icon name="folder" />}
            title="Show in folder"
            onClick={() => void ctx.shell.revealInFileManager(path, 'project').catch(() => {})}
          >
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
          <Empty icon="file">Snitch shows Markdown and SARIF reports. Open this file with Show in folder.</Empty>
        </div>
      ) : kind === 'sarif' ? (
        <SarifView ctx={ctx} text={content ?? ''} projectRoot={root} />
      ) : (
        <MarkdownReport ctx={ctx} text={content ?? ''} />
      )}
    </div>
  )
}
