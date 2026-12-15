import { useEffect } from 'react'
import type { MiniWidgetProps } from '@quadflow/plugin-api'
import { currentMonth, filterRows, formatTokens, formatUsd, groupBy, monthLabel, sumRows } from './model'
import { bind, useSpendStore } from './store'

/**
 * Toolbar widget: this month's list-price cost (and/or tokens). It never runs
 * reckon itself — it shows what the startup run, the background refresh or the
 * tile fetched. The tooltip lists the month's cost per source.
 */
export default function TokenSpendMiniWidget({ ctx }: MiniWidgetProps) {
  const status = useSpendStore((s) => s.status)
  const report = useSpendStore((s) => s.report)
  const metric = useSpendStore((s) => s.settings.miniMetric)
  useEffect(() => bind(ctx), [ctx])

  if (status === 'missing') {
    return (
      <span className="qf-ts-mini qf-ts-mini--muted" title="Token Spend: reckon is not installed — open the tile for the install command" data-testid="spend-mini-widget">
        $—
      </span>
    )
  }
  const month = currentMonth()
  const rows = filterRows(report?.rows ?? [], { month })
  const t = sumRows(rows)
  const tip = report
    ? [`Token Spend · ${monthLabel(month)} (list prices)`, ...groupBy(rows, 'source').map((g) => `${g.label}: ${formatUsd(g.costUsd)} · ${formatTokens(g.tokens)} tokens`)].join('\n')
    : 'Token Spend: reading usage…'
  const cost = report ? formatUsd(t.costUsd) : '…'
  const tokens = report ? formatTokens(t.tokens) : '…'
  return (
    <span className="qf-ts-mini" title={tip} data-testid="spend-mini-widget" data-metric={metric}>
      {metric !== 'tokens' && <span className="qf-ts-mini__cost">{cost}</span>}
      {metric !== 'cost' && <span className="qf-ts-mini__tokens">{tokens}</span>}
    </span>
  )
}
