import { Fragment, useEffect, useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, EmptyState, Icon, Spinner } from '@quadflow/ui'
import { filterRows, formatTokens, formatUsd, monthLabel, timeAgo, type SpendRow } from './model'
import {
  GIT_RECKON_INSTALL,
  GIT_RECKON_URL,
  UNMATCHED,
  monthElapsed,
  outputTotals,
  projectHistory,
  projectOutput,
  projectToMonthEnd,
  repoLabel,
  skippedRepos,
  type GitMonth,
  type ProjectMonth,
} from './output'
import { clearOutputCache, refreshOutput, useSpendStore } from './store'

const fmtCount = (n: number) => n.toLocaleString('en-US')
const perK = (v: number | null) => (v === null ? '—' : formatUsd(v))
/** Months shown in the chart and the trend column. */
const CHART_MONTHS = 24
const TREND_MONTHS = 12

function Stat({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div className="qf-ts__stat" data-testid={testId}>
      <span className="qf-ts__stat-label">{label}</span>
      <span className="qf-ts__stat-value">{value}</span>
      {sub && <span className="qf-ts__stat-sub">{sub}</span>}
    </div>
  )
}

/** Cost and changed lines per month, each scaled to its own maximum. */
function PairedHistory({
  months,
  spend,
  selected,
  onSelect,
}: {
  months: GitMonth[]
  spend: SpendRow[]
  selected: string
  onSelect: (m: string) => void
}) {
  const points = [...months]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-CHART_MONTHS)
    .map((m) => ({
      month: m.month,
      lines: m.repos.reduce((s, r) => s + r.changedLines, 0),
      commits: m.repos.reduce((s, r) => s + r.commits, 0),
      cost: filterRows(spend, { month: m.month }).reduce((s, r) => s + r.costUsd, 0),
    }))
  if (points.length < 2) return null
  const maxCost = Math.max(...points.map((p) => p.cost), 0)
  const maxLines = Math.max(...points.map((p) => p.lines), 0)
  const h = (v: number, max: number) => (max > 0 && v > 0 ? Math.max((v / max) * 100, 4) : 0)
  const dense = points.length > 12
  return (
    <section className="qf-ts__card" data-testid="output-history">
      <header className="qf-ts__card-head">
        <h3 className="qf-ts__card-title">Cost and changed lines per month</h3>
        <span className="qf-ts__spacer" />
        <span className="qf-ts__legend">
          <i className="qf-ts__key qf-ts__key--cost" /> cost
          <i className="qf-ts__key qf-ts__key--lines" /> lines
        </span>
      </header>
      <div className={`qf-ts__bars${dense ? ' qf-ts__bars--dense' : ''}`} role="list">
        {points.map((p) => {
          const on = selected === p.month
          return (
            <button
              key={p.month}
              type="button"
              role="listitem"
              className={`qf-ts__bar${on ? ' qf-ts__bar--on' : ''}`}
              title={`${monthLabel(p.month)}: ${formatUsd(p.cost)} · ${fmtCount(p.lines)} changed lines · ${fmtCount(p.commits)} commits`}
              aria-label={`${monthLabel(p.month)}: ${formatUsd(p.cost)}, ${fmtCount(p.lines)} changed lines`}
              aria-pressed={on}
              onClick={() => onSelect(on ? 'all' : p.month)}
            >
              {!dense && <span className="qf-ts__bar-value">{formatTokens(p.lines)}</span>}
              <span className="qf-ts__bar-track qf-ts__bar-track--pair">
                <span className="qf-ts__bar-fill" style={{ height: `${h(p.cost, maxCost)}%` }} />
                <span className="qf-ts__bar-fill qf-ts__bar-fill--lines" style={{ height: `${h(p.lines, maxLines)}%` }} />
              </span>
              <span className="qf-ts__bar-label">{dense ? monthLabel(p.month, true).slice(0, 1) : monthLabel(p.month, true)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** Changed lines per month as tiny bars; the selected month stands out. */
function Trend({ points, selected }: { points: ProjectMonth[]; selected: string }) {
  const shown = points.slice(-TREND_MONTHS)
  const max = Math.max(...shown.map((p) => p.changedLines), 0)
  const w = 4
  const gap = 1
  const H = 18
  return (
    <svg
      className="qf-ts__trend"
      width={shown.length * (w + gap)}
      height={H}
      viewBox={`0 0 ${shown.length * (w + gap)} ${H}`}
      role="img"
      aria-label={`Changed lines, last ${shown.length} months`}
    >
      {shown.map((p, i) => {
        const v = max > 0 ? (p.changedLines / max) * H : 0
        const bh = p.changedLines > 0 ? Math.max(v, 1.5) : 0
        return (
          <rect
            key={p.month}
            x={i * (w + gap)}
            y={H - bh}
            width={w}
            height={bh}
            rx={1}
            className={p.month === selected ? 'qf-ts__trend-bar qf-ts__trend-bar--on' : 'qf-ts__trend-bar'}
          >
            <title>{`${monthLabel(p.month)}: ${fmtCount(p.changedLines)} lines`}</title>
          </rect>
        )
      })}
    </svg>
  )
}

/** One project's months with activity, newest first. */
function ProjectMonths({ points, onSelect }: { points: ProjectMonth[]; onSelect: (m: string) => void }) {
  const active = [...points].reverse().filter((p) => p.commits > 0 || p.costUsd > 0)
  if (active.length === 0) return <p className="qf-ts__muted">No activity in the saved months.</p>
  return (
    <table className="qf-ts__table qf-ts__table--sub">
      <tbody>
        {active.map((p) => (
          <tr key={p.month}>
            <td>
              <button type="button" className="qf-ts__link" onClick={() => onSelect(p.month)}>
                {monthLabel(p.month)}
              </button>
            </td>
            <td className="qf-ts__num">{fmtCount(p.commits)}</td>
            <td className="qf-ts__num" title={`+${fmtCount(p.insertions)} −${fmtCount(p.deletions)}`}>
              {formatTokens(p.changedLines)}
            </td>
            <td className="qf-ts__num qf-ts__cost">{formatUsd(p.costUsd)}</td>
            <td className="qf-ts__num">{perK(p.changedLines > 0 ? (p.costUsd / p.changedLines) * 1000 : null)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function InstallGitReckon({ ctx }: { ctx: PluginContext }) {
  const [copied, setCopied] = useState(false)
  return (
    <EmptyState
      title="git-reckon isn't installed"
      description={
        <span className="qf-ts__install" data-testid="output-missing">
          The Output view counts commits and changed lines with Bob's git-reckon CLI. Install it with Rust's cargo, then refresh:
          <code className="qf-ts__code">{GIT_RECKON_INSTALL}</code>
        </span>
      }
      action={
        <div className="qf-ts__actions">
          <Button
            size="sm"
            onClick={() =>
              void ctx.clipboard.writeText(GIT_RECKON_INSTALL).then(
                () => setCopied(true),
                (e) => ctx.log.warn('copy failed:', e),
              )
            }
          >
            <Icon name="copy" /> {copied ? 'Copied' : 'Copy command'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void ctx.shell.openExternal(GIT_RECKON_URL).catch(() => undefined)}>
            <Icon name="external" /> git-reckon on GitHub
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void refreshOutput()}>
            <Icon name="refresh" /> Check again
          </Button>
        </div>
      }
    />
  )
}

/** "Mine / Everyone": whose commits count (the `outputAllAuthors` setting; each choice keeps its own saved history). */
function AuthorToggle({ ctx, allAuthors }: { ctx: PluginContext; allAuthors: boolean }) {
  const opts = [
    { all: false, label: 'Mine', title: 'Commits by each repository’s git user.email (agents committing as you count)' },
    { all: true, label: 'Everyone', title: 'Commits by every author' },
  ]
  return (
    <div className="qf-ts__seg" role="tablist" aria-label="Whose commits">
      {opts.map((o) => (
        <button
          key={o.label}
          type="button"
          role="tab"
          title={o.title}
          aria-selected={allAuthors === o.all}
          className={`qf-ts__seg-btn${allAuthors === o.all ? ' qf-ts__seg-btn--on' : ''}`}
          onClick={() => {
            if (allAuthors !== o.all) void ctx.settings.set('outputAllAuthors', o.all).catch((e) => ctx.log.warn('could not change setting:', e))
          }}
          data-testid={`output-authors-${o.all ? 'all' : 'mine'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function OutputView({
  ctx,
  month,
  source,
  onSelectMonth,
}: {
  ctx: PluginContext
  month: string
  source: string
  onSelectMonth: (m: string) => void
}) {
  const output = useSpendStore((s) => s.output)
  const report = useSpendStore((s) => s.report)
  const allAuthors = useSpendStore((s) => s.settings.outputAllAuthors)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    void refreshOutput()
  }, [])

  const monthsLoaded = useMemo(() => Object.values(output.months), [output.months])
  const spend = useMemo(() => filterRows(report?.rows ?? [], { source }), [report, source])
  const inRange = useMemo(() => (month === 'all' ? monthsLoaded : monthsLoaded.filter((m) => m.month === month)), [monthsLoaded, month])
  const spendInRange = useMemo(() => {
    // "All months" means the months git history covers, so cost and lines are over the same span.
    const covered = new Set(monthsLoaded.map((m) => m.month))
    return filterRows(spend, { month }).filter((r) => covered.has(r.month))
  }, [spend, month, monthsLoaded])
  const rows = useMemo(() => projectOutput(inRange, spendInRange), [inRange, spendInRange])
  const totals = useMemo(() => outputTotals(rows), [rows])
  const history = useMemo(() => projectHistory(monthsLoaded, spend), [monthsLoaded, spend])
  const skipped = useMemo(() => skippedRepos(monthsLoaded), [monthsLoaded])

  const toolbar = (
    <div className="qf-ts__subbar">
      <AuthorToggle ctx={ctx} allAuthors={allAuthors} />
      <span className="qf-ts__spacer" />
      <span className="qf-ts__muted" data-testid="output-progress">
        {output.reading
          ? `Reading ${monthLabel(output.reading)}${output.progress && output.progress.total > 1 ? ` · ${output.progress.done + 1} of ${output.progress.total}` : ''}…`
          : monthsLoaded.length
            ? `${monthsLoaded.length} months of history saved`
            : ''}
      </span>
    </div>
  )

  if (output.status === 'missing') return <InstallGitReckon ctx={ctx} />
  if (monthsLoaded.length === 0) {
    if (output.status === 'error') {
      return (
        <EmptyState
          title="git-reckon failed"
          description={<span className="qf-ts__error" data-testid="output-error">{output.error ?? 'Unknown error'}</span>}
          action={
            <Button size="sm" onClick={() => void refreshOutput()}>
              Try again
            </Button>
          }
        />
      )
    }
    return (
      <>
        {toolbar}
        <div className="qf-ts__center">
          <Spinner size="md" label="Counting commits with git-reckon" />
          <span className="qf-ts__muted">
            Counting commits in your QuadFlow projects{output.reading ? ` (${monthLabel(output.reading)})` : ''}… the first read goes back through your
            history once; after that only the current month is read again.
          </span>
        </div>
      </>
    )
  }

  const label = month === 'all' ? `All ${monthsLoaded.length} months` : monthLabel(month)
  const missingMonth = month !== 'all' && !output.months[month]
  const elapsed = month === 'all' ? null : monthElapsed(month)
  const paceLines = projectToMonthEnd(totals.changedLines, elapsed)
  const paceCost = projectToMonthEnd(totals.matchedCostUsd + totals.unmatchedCostUsd, elapsed)
  const net = totals.insertions - totals.deletions
  const matched = rows.filter((r) => r.key !== UNMATCHED)
  const maxCost = Math.max(...rows.map((r) => r.costUsd), 0)
  const colSpan = 6

  return (
    <>
      {toolbar}
      {missingMonth && <p className="qf-ts__muted">Reading {label}…</p>}
      <div className="qf-ts__stats">
        <Stat
          label={`Changed lines · ${label}`}
          value={formatTokens(totals.changedLines)}
          sub={
            paceLines !== null
              ? `on pace for ${formatTokens(paceLines)} · net ${net >= 0 ? '+' : '−'}${formatTokens(Math.abs(net))}`
              : `+${formatTokens(totals.insertions)} · −${formatTokens(totals.deletions)} · net ${net >= 0 ? '+' : '−'}${formatTokens(Math.abs(net))}`
          }
          testId="output-lines"
        />
        <Stat
          label="Commits"
          value={fmtCount(totals.commits)}
          sub={`${allAuthors ? 'all authors' : 'yours'} · ${matched.filter((r) => r.commits > 0).length} projects`}
          testId="output-commits"
        />
        <Stat label="Cost per 1,000 lines" value={perK(totals.costPerKLines)} sub="spend in these repos ÷ lines" testId="output-per-k" />
        <Stat
          label="Cost per commit"
          value={totals.commits > 0 ? formatUsd(totals.matchedCostUsd / totals.commits) : '—'}
          sub={paceCost !== null ? `month on pace for ${formatUsd(paceCost)}` : `${formatUsd(totals.matchedCostUsd)} in repos`}
          testId="output-per-commit"
        />
        {totals.unmatchedCostUsd > 0 && (
          <Stat label="Spend outside repos" value={formatUsd(totals.unmatchedCostUsd)} sub="not in a git project" testId="output-unmatched" />
        )}
      </div>

      <PairedHistory months={monthsLoaded} spend={spend} selected={month} onSelect={onSelectMonth} />

      <section className="qf-ts__card" data-testid="output-breakdown">
        <header className="qf-ts__card-head">
          <h3 className="qf-ts__card-title">By project</h3>
          <span className="qf-ts__spacer" />
          <span className="qf-ts__muted">click a project for its months</span>
        </header>
        {rows.length === 0 ? (
          <p className="qf-ts__muted">No commits or spend in {label}.</p>
        ) : (
          <table className="qf-ts__table qf-ts__table--output">
            <thead>
              <tr>
                <th>Project</th>
                <th className="qf-ts__trend-col" title={`Changed lines, last ${TREND_MONTHS} months`}>
                  Trend
                </th>
                <th className="qf-ts__num">Commits</th>
                <th className="qf-ts__num">Lines</th>
                <th className="qf-ts__num">Cost</th>
                <th className="qf-ts__num" title="Cost per 1,000 changed lines">
                  $/1k
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const outside = r.key === UNMATCHED
                const isOpen = open === r.key
                const points = history.get(r.key) ?? []
                return (
                  <Fragment key={r.key}>
                    <tr
                      data-testid="output-project"
                      className={`qf-ts__row--click${outside ? ' qf-ts__row--muted' : ''}${isOpen ? ' qf-ts__row--open' : ''}`}
                      onClick={() => setOpen(isOpen ? null : r.key)}
                      aria-expanded={isOpen}
                    >
                      <td>
                        <div className="qf-ts__name" title={outside ? 'Agent spend in folders that are not one of your QuadFlow git projects' : r.label}>
                          <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} className="qf-ts__chev" />
                          {outside ? 'Outside your git projects' : r.label}
                        </div>
                        <div className="qf-ts__share">
                          <span className="qf-ts__share-fill" style={{ width: `${maxCost > 0 ? Math.round((r.costUsd / maxCost) * 100) : 0}%` }} />
                        </div>
                      </td>
                      <td className="qf-ts__trend-col">{!outside && points.length > 1 && <Trend points={points} selected={month} />}</td>
                      <td className="qf-ts__num">{outside ? '—' : fmtCount(r.commits)}</td>
                      <td className="qf-ts__num" title={`+${fmtCount(r.insertions)} −${fmtCount(r.deletions)}`}>
                        {outside ? '—' : formatTokens(r.changedLines)}
                      </td>
                      <td className="qf-ts__num qf-ts__cost">{formatUsd(r.costUsd)}</td>
                      <td className="qf-ts__num">{perK(r.costPerKLines)}</td>
                    </tr>
                    {isOpen && (
                      <tr className="qf-ts__row--detail" data-testid="output-project-detail">
                        <td colSpan={colSpan}>
                          <ProjectMonths
                            points={points}
                            onSelect={(m) => {
                              setOpen(r.key)
                              onSelectMonth(m)
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </section>

      <p className="qf-ts__muted">
        {allAuthors ? 'Every author' : 'Your commits only (each repository’s git user.email, which includes agents committing as you)'} ·
        changed lines include generated files unless you leave their types out in Settings.
      </p>
      <details className="qf-ts__warnings" data-testid="output-cache">
        <summary>Saved history</summary>
        <p className="qf-ts__muted">
          git-reckon reads each closed month once; it is saved and never read again. The current month (and projects you add later) are read on each
          refresh. {output.cachedAt ? `Oldest month read ${timeAgo(output.cachedAt)}.` : ''}
        </p>
        <Button size="sm" variant="ghost" onClick={() => void clearOutputCache()} data-testid="output-clear-cache">
          <Icon name="refresh" /> Read all history again
        </Button>
      </details>
      {skipped.length > 0 && (
        <details className="qf-ts__warnings" data-testid="output-skipped">
          <summary>
            {skipped.length} of {output.projectCount} QuadFlow projects skipped
          </summary>
          <ul className="qf-ts__skipped">
            {skipped.map((s) => (
              <li key={s.repo} title={s.repo}>
                <b>{repoLabel(s.repo)}</b> <span>{s.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {output.status === 'ok' && output.error && <p className="qf-ts__muted">Last git-reckon run failed: {output.error}</p>}
    </>
  )
}
