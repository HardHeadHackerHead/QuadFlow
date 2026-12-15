import { useEffect, useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, EmptyState, Icon, Spinner } from '@quadflow/ui'
import { filterRows, formatTokens, formatUsd, monthLabel, type SpendRow } from './model'
import {
  GIT_RECKON_INSTALL,
  GIT_RECKON_URL,
  UNMATCHED,
  outputTotals,
  projectOutput,
  repoLabel,
  skippedRepos,
  type GitMonth,
} from './output'
import { refreshOutput, useSpendStore } from './store'

const fmtCount = (n: number) => n.toLocaleString('en-US')
const perK = (v: number | null) => (v === null ? '—' : formatUsd(v))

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
    .map((m) => ({
      month: m.month,
      lines: m.repos.reduce((s, r) => s + r.changedLines, 0),
      cost: filterRows(spend, { month: m.month }).reduce((s, r) => s + r.costUsd, 0),
    }))
  if (points.length < 2) return null
  const maxCost = Math.max(...points.map((p) => p.cost), 0)
  const maxLines = Math.max(...points.map((p) => p.lines), 0)
  const h = (v: number, max: number) => (max > 0 && v > 0 ? Math.max((v / max) * 100, 6) : 0)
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
      <div className="qf-ts__bars" role="list">
        {points.map((p) => {
          const on = selected === p.month
          return (
            <button
              key={p.month}
              type="button"
              role="listitem"
              className={`qf-ts__bar${on ? ' qf-ts__bar--on' : ''}`}
              title={`${monthLabel(p.month)}: ${formatUsd(p.cost)} · ${fmtCount(p.lines)} changed lines`}
              aria-label={`${monthLabel(p.month)}: ${formatUsd(p.cost)}, ${fmtCount(p.lines)} changed lines`}
              aria-pressed={on}
              onClick={() => onSelect(on ? 'all' : p.month)}
            >
              <span className="qf-ts__bar-value">{formatTokens(p.lines)}</span>
              <span className="qf-ts__bar-track qf-ts__bar-track--pair">
                <span className="qf-ts__bar-fill" style={{ height: `${h(p.cost, maxCost)}%` }} />
                <span className="qf-ts__bar-fill qf-ts__bar-fill--lines" style={{ height: `${h(p.lines, maxLines)}%` }} />
              </span>
              <span className="qf-ts__bar-label">{monthLabel(p.month, true)}</span>
            </button>
          )
        })}
      </div>
    </section>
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

  useEffect(() => {
    void refreshOutput()
  }, [])

  const monthsLoaded = useMemo(() => Object.values(output.months), [output.months])
  const spend = useMemo(() => filterRows(report?.rows ?? [], { source }), [report, source])
  const inRange = useMemo(() => (month === 'all' ? monthsLoaded : monthsLoaded.filter((m) => m.month === month)), [monthsLoaded, month])
  const spendInRange = useMemo(() => filterRows(spend, { month }), [spend, month])
  const rows = useMemo(() => projectOutput(inRange, spendInRange), [inRange, spendInRange])
  const totals = useMemo(() => outputTotals(rows), [rows])
  const skipped = useMemo(() => skippedRepos(monthsLoaded), [monthsLoaded])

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
      <div className="qf-ts__center">
        <Spinner size="md" label="Counting commits with git-reckon" />
        <span className="qf-ts__muted">
          Counting commits in your QuadFlow projects{output.reading ? ` (${monthLabel(output.reading)})` : ''}…
        </span>
      </div>
    )
  }

  const label = month === 'all' ? 'All months' : monthLabel(month)
  const missingMonth = month !== 'all' && !output.months[month]
  return (
    <>
      {missingMonth && <p className="qf-ts__muted">Reading {label}…</p>}
      <div className="qf-ts__stats">
        <Stat
          label={`Changed lines · ${label}`}
          value={formatTokens(totals.changedLines)}
          sub={`+${formatTokens(totals.insertions)} · −${formatTokens(totals.deletions)}`}
          testId="output-lines"
        />
        <Stat label="Commits" value={fmtCount(totals.commits)} sub={allAuthors ? 'all authors' : 'yours'} testId="output-commits" />
        <Stat
          label="Cost per 1,000 lines"
          value={perK(totals.costPerKLines)}
          sub="spend in these repos ÷ lines"
          testId="output-per-k"
        />
        {totals.unmatchedCostUsd > 0 && (
          <Stat label="Spend outside repos" value={formatUsd(totals.unmatchedCostUsd)} sub="not in a git project" testId="output-unmatched" />
        )}
      </div>

      <PairedHistory months={monthsLoaded} spend={spend} selected={month} onSelect={onSelectMonth} />

      <section className="qf-ts__card" data-testid="output-breakdown">
        <header className="qf-ts__card-head">
          <h3 className="qf-ts__card-title">By project</h3>
        </header>
        {rows.length === 0 ? (
          <p className="qf-ts__muted">No commits or spend in {label.toLowerCase() === 'all months' ? 'this selection' : label}.</p>
        ) : (
          <table className="qf-ts__table qf-ts__table--output">
            <thead>
              <tr>
                <th>Project</th>
                <th className="qf-ts__num">Commits</th>
                <th className="qf-ts__num">Lines</th>
                <th className="qf-ts__num">Cost</th>
                <th className="qf-ts__num" title="Cost per 1,000 changed lines">$/1k</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-testid="output-project" className={r.key === UNMATCHED ? 'qf-ts__row--muted' : undefined}>
                  <td>
                    <div className="qf-ts__name" title={r.key === UNMATCHED ? 'Agent spend in folders that are not one of your QuadFlow git projects' : r.label}>
                      {r.key === UNMATCHED ? 'Outside your git projects' : r.label}
                    </div>
                  </td>
                  <td className="qf-ts__num">{r.key === UNMATCHED ? '—' : fmtCount(r.commits)}</td>
                  <td className="qf-ts__num" title={`+${fmtCount(r.insertions)} −${fmtCount(r.deletions)}`}>
                    {r.key === UNMATCHED ? '—' : formatTokens(r.changedLines)}
                  </td>
                  <td className="qf-ts__num qf-ts__cost">{formatUsd(r.costUsd)}</td>
                  <td className="qf-ts__num">{perK(r.costPerKLines)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <p className="qf-ts__muted">
        {allAuthors ? 'Every author' : 'Your commits only (each repository’s git user.email, which includes agents committing as you)'} ·
        changed lines include generated files unless you leave their types out in Settings.
      </p>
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
