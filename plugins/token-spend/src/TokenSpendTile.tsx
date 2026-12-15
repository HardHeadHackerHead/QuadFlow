import { useEffect, useMemo, useState } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { Button, EmptyState, Icon, IconButton, Select, Spinner } from '@quadflow/ui'
import {
  INSTALL_COMMAND,
  RECKON_URL,
  currentMonth,
  filterRows,
  formatTokens,
  formatUsd,
  groupBy,
  monthLabel,
  monthlyTotals,
  monthsOf,
  sourceLabel,
  sourcesOf,
  sumRows,
  timeAgo,
  type GroupDim,
  type MonthTotal,
  type OpenRouterBalance,
} from './model'
import { bind, refresh, useSpendStore } from './store'
import OutputView from './OutputView'

type Tab = 'cost' | 'output'

interface ViewState {
  tab: Tab
  month: string
  source: string
  dim: GroupDim
}

const TABS: { id: Tab; label: string; title: string }[] = [
  { id: 'cost', label: 'Cost', title: 'Tokens and list-price cost (reckon)' },
  { id: 'output', label: 'Output', title: 'Commits and changed lines next to cost (git-reckon)' },
]

const DIMS: { id: GroupDim; label: string }[] = [
  { id: 'source', label: 'Source' },
  { id: 'model', label: 'Model' },
  { id: 'project', label: 'Project' },
]

export function CoinIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <ellipse cx="12" cy="6" rx="7" ry="3" />
      <path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6" />
      <path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6" />
    </svg>
  )
}

function Stat({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div className="qf-ts__stat" data-testid={testId}>
      <span className="qf-ts__stat-label">{label}</span>
      <span className="qf-ts__stat-value">{value}</span>
      {sub && <span className="qf-ts__stat-sub">{sub}</span>}
    </div>
  )
}

function History({ months, selected, onSelect }: { months: MonthTotal[]; selected: string; onSelect: (m: string) => void }) {
  const shown = months.slice(-12)
  const max = Math.max(...shown.map((m) => m.costUsd), 0)
  if (shown.length < 2) return null
  return (
    <section className="qf-ts__card" data-testid="spend-history">
      <h3 className="qf-ts__card-title">Cost per month</h3>
      <div className="qf-ts__bars" role="list">
        {shown.map((m) => {
          const pct = max > 0 ? (m.costUsd / max) * 100 : 0
          const on = selected === m.month
          return (
            <button
              key={m.month}
              type="button"
              role="listitem"
              className={`qf-ts__bar${on ? ' qf-ts__bar--on' : ''}`}
              title={`${monthLabel(m.month)}: ${formatUsd(m.costUsd)} · ${formatTokens(m.tokens)} tokens`}
              aria-label={`${monthLabel(m.month)}: ${formatUsd(m.costUsd)}`}
              aria-pressed={on}
              onClick={() => onSelect(on ? 'all' : m.month)}
            >
              <span className="qf-ts__bar-value">{formatUsd(m.costUsd)}</span>
              <span className="qf-ts__bar-track">
                <span className="qf-ts__bar-fill" style={{ height: `${Math.max(pct, m.costUsd > 0 ? 6 : 0)}%` }} />
              </span>
              <span className="qf-ts__bar-label">{monthLabel(m.month, true)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function Balance({ b }: { b: OpenRouterBalance }) {
  return (
    <p className="qf-ts__muted" data-testid="spend-balance">
      OpenRouter balance: {formatUsd(b.totalCredits - b.totalUsage)} (used {formatUsd(b.totalUsage)} of {formatUsd(b.totalCredits)} purchased)
    </p>
  )
}

function NotInstalled({ ctx, error }: { ctx: TileProps['ctx']; error: string | null }) {
  const [copied, setCopied] = useState(false)
  return (
    <EmptyState
      icon={<CoinIcon className="qf-ts__empty-icon" />}
      title="reckon isn't installed"
      description={
        <span className="qf-ts__install" data-testid="spend-missing">
          Token Spend reads your agents' session logs with the reckon CLI. Install it with Rust's cargo, then refresh:
          <code className="qf-ts__code">{INSTALL_COMMAND}</code>
          {error && <span className="qf-ts__muted">{error}</span>}
        </span>
      }
      action={
        <div className="qf-ts__actions">
          <Button
            size="sm"
            onClick={() =>
              void ctx.clipboard.writeText(INSTALL_COMMAND).then(
                () => setCopied(true),
                (e) => ctx.log.warn('copy failed:', e),
              )
            }
          >
            <Icon name="copy" /> {copied ? 'Copied' : 'Copy command'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void ctx.shell.openExternal(RECKON_URL).catch((e) => ctx.log.warn('open failed:', e))}>
            <Icon name="external" /> reckon on GitHub
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void refresh()}>
            <Icon name="refresh" /> Check again
          </Button>
        </div>
      }
    />
  )
}

export default function TokenSpendTile({ ctx, instance, setState: saveState }: TileProps) {
  const status = useSpendStore((s) => s.status)
  const report = useSpendStore((s) => s.report)
  const error = useSpendStore((s) => s.error)
  const warnings = useSpendStore((s) => s.warnings)
  const checkedAt = useSpendStore((s) => s.checkedAt)
  const refreshing = useSpendStore((s) => s.refreshing)
  const outputReadingMonth = useSpendStore((s) => s.output.reading)

  const saved = (instance.state && typeof instance.state === 'object' ? instance.state : {}) as Partial<ViewState>
  const [view, setView] = useState<ViewState>({
    tab: saved.tab === 'output' ? 'output' : 'cost',
    month: typeof saved.month === 'string' ? saved.month : currentMonth(),
    source: typeof saved.source === 'string' ? saved.source : 'all',
    dim: saved.dim === 'model' || saved.dim === 'project' ? saved.dim : 'source',
  })
  const update = (patch: Partial<ViewState>) => {
    setView((v) => {
      const next = { ...v, ...patch }
      saveState({ ...next })
      return next
    })
  }

  useEffect(() => {
    bind(ctx)
    // A tile opening is a good moment for fresh numbers (the store dedupes runs).
    if (useSpendStore.getState().status !== 'loading') void refresh()
  }, [ctx])

  const rows = report?.rows ?? []
  const months = useMemo(() => monthsOf(rows), [rows])
  const sources = useMemo(() => sourcesOf(rows), [rows])
  // A saved month with no data (e.g. a new month just started) falls back to "all".
  const month = view.month === 'all' || months.includes(view.month) ? view.month : months.length ? view.month : 'all'
  const bySource = useMemo(() => filterRows(rows, { source: view.source }), [rows, view.source])
  const filtered = useMemo(() => filterRows(bySource, { month }), [bySource, month])
  const totals = useMemo(() => sumRows(filtered), [filtered])
  const groups = useMemo(() => groupBy(filtered, view.dim), [filtered, view.dim])
  const history = useMemo(() => monthlyTotals(bySource), [bySource])

  const monthOptions = [
    { value: 'all', label: 'All months' },
    ...(months.includes(currentMonth()) ? [] : [{ value: currentMonth(), label: `${monthLabel(currentMonth())} (no usage yet)` }]),
    ...months.map((m) => ({ value: m, label: monthLabel(m) })),
  ]
  const sourceOptions = [{ value: 'all', label: 'All sources' }, ...sources.map((s) => ({ value: s, label: sourceLabel(s) }))]

  let body
  if (status === 'missing') {
    body = <NotInstalled ctx={ctx} error={null} />
  } else if (!report && (status === 'loading' || status === 'idle')) {
    body = (
      <div className="qf-ts__center">
        <Spinner size="md" label="Reading usage with reckon" />
        <span className="qf-ts__muted">Reading session logs… the first run can take a while.</span>
      </div>
    )
  } else if (!report) {
    body = (
      <EmptyState
        title="reckon failed"
        description={<span className="qf-ts__error" data-testid="spend-error">{error ?? 'Unknown error'}</span>}
        action={
          <Button size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        }
      />
    )
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        title="No usage found"
        description="reckon found no session logs from Claude Code, Codex, Gemini, Pi or OpenCode on this machine (and no OpenRouter key)."
      />
    )
  } else if (view.tab === 'output') {
    body = <OutputView ctx={ctx} month={month} source={view.source} onSelectMonth={(m) => update({ month: m })} />
  } else {
    const label = month === 'all' ? 'All months' : monthLabel(month)
    body = (
      <>
        <div className="qf-ts__stats">
          <Stat label={`Cost · ${label}`} value={formatUsd(totals.costUsd)} sub="at list prices" testId="spend-total-cost" />
          <Stat label="Tokens" value={formatTokens(totals.tokens)} sub={`${formatTokens(totals.input)} in · ${formatTokens(totals.output)} out`} testId="spend-total-tokens" />
          <Stat
            label="Cache"
            value={formatTokens(totals.cacheRead + totals.cacheWrite)}
            sub={`${formatTokens(totals.cacheRead)} read · ${formatTokens(totals.cacheWrite)} write`}
          />
          {totals.reasoning > 0 && <Stat label="Reasoning" value={formatTokens(totals.reasoning)} />}
        </div>

        <History months={history} selected={month} onSelect={(m) => update({ month: m })} />

        <section className="qf-ts__card" data-testid="spend-breakdown">
          <header className="qf-ts__card-head">
            <h3 className="qf-ts__card-title">Breakdown</h3>
            <span className="qf-ts__spacer" />
            <div className="qf-ts__seg" role="tablist" aria-label="Group by">
              {DIMS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={view.dim === d.id}
                  className={`qf-ts__seg-btn${view.dim === d.id ? ' qf-ts__seg-btn--on' : ''}`}
                  onClick={() => update({ dim: d.id })}
                  data-testid={`spend-dim-${d.id}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </header>
          {groups.length === 0 ? (
            <p className="qf-ts__muted">No usage in {label.toLowerCase() === 'all months' ? 'this selection' : label}.</p>
          ) : (
            <table className="qf-ts__table">
              <thead>
                <tr>
                  <th>{DIMS.find((d) => d.id === view.dim)?.label}</th>
                  <th className="qf-ts__num">Tokens</th>
                  <th className="qf-ts__num">Cost</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.key} data-testid="spend-group" title={g.key}>
                    <td>
                      <div className="qf-ts__name">{g.label}</div>
                      <div className="qf-ts__share">
                        <span className="qf-ts__share-fill" style={{ width: `${Math.round(g.share * 100)}%` }} />
                      </div>
                    </td>
                    <td className="qf-ts__num" title={`${g.input.toLocaleString()} in · ${g.output.toLocaleString()} out · ${g.cacheRead.toLocaleString()} cache read · ${g.cacheWrite.toLocaleString()} cache write`}>
                      {formatTokens(g.tokens)}
                    </td>
                    <td className="qf-ts__num qf-ts__cost">{formatUsd(g.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {report.balance && <Balance b={report.balance} />}
        {warnings && (
          <details className="qf-ts__warnings">
            <summary>reckon warnings</summary>
            <pre>{warnings}</pre>
          </details>
        )}
      </>
    )
  }

  return (
    <div className="qf-ts" data-testid="token-spend">
      <header className="qf-ts__header">
        <CoinIcon className="qf-ts__icon" />
        <h2 className="qf-ts__title">Token Spend</h2>
        <div className="qf-ts__seg qf-ts__tabs" role="tablist" aria-label="View">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              title={t.title}
              aria-selected={view.tab === t.id}
              className={`qf-ts__seg-btn${view.tab === t.id ? ' qf-ts__seg-btn--on' : ''}`}
              onClick={() => update({ tab: t.id })}
              data-testid={`spend-tab-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="qf-ts__spacer" />
        {report && rows.length > 0 && (
          <>
            <Select size="sm" aria-label="Source" value={view.source} options={sourceOptions} onChange={(v) => update({ source: v })} />
            <Select size="sm" aria-label="Month" value={month} options={monthOptions} onChange={(v) => update({ month: v })} />
          </>
        )}
        <IconButton label="Refresh now" disabled={refreshing} onClick={() => void refresh()} data-testid="spend-refresh">
          <Icon name="refresh" className={refreshing ? 'qf-ts__spin' : undefined} />
        </IconButton>
      </header>
      <div className="qf-ts__body">{body}</div>
      <footer className="qf-ts__footer">
        <span data-testid="spend-last-checked">
          {view.tab === 'output' && outputReadingMonth
            ? `Counting commits (${monthLabel(outputReadingMonth)})…`
            : refreshing
              ? 'Reading…'
              : checkedAt
                ? `Updated ${timeAgo(checkedAt)}`
                : 'Not read yet'}
          {status === 'ok' && error ? ` · last refresh failed: ${error}` : ''}
        </span>
        <span>
          via{' '}
          <a
            href={RECKON_URL}
            onClick={(e) => {
              e.preventDefault()
              void ctx.shell.openExternal(RECKON_URL).catch(() => undefined)
            }}
          >
            reckon
          </a>
        </span>
      </footer>
    </div>
  )
}
