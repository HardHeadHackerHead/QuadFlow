import { useState } from 'react'
import { Tabs } from '@quadflow/ui'
import { railway } from '../api'
import { errorRate, formatMetric, seriesOf, type Tone } from '../model'
import type { Measurement } from '../types'
import { ErrorLine, Loading, Spark, useInterval, useLoad } from './common'
import type { ServiceCtx } from './ServiceView'

const RANGES = [
  { value: '1', label: '1h' },
  { value: '6', label: '6h' },
  { value: '24', label: '24h' },
  { value: '168', label: '7d' },
]

const CARDS: { m: Measurement; label: string; tone: Tone }[] = [
  { m: 'CPU_USAGE', label: 'CPU', tone: 'primary' },
  { m: 'MEMORY_USAGE_GB', label: 'Memory', tone: 'success' },
  { m: 'NETWORK_RX_GB', label: 'Network in', tone: 'warning' },
  { m: 'NETWORK_TX_GB', label: 'Network out', tone: 'warning' },
]

export function Metrics({ s }: { s: ServiceCtx }) {
  const { ctx, project, instance } = s
  const api = railway(ctx)
  const [hours, setHours] = useState('6')
  const { data, error, loading, reload } = useLoad(
    () => api.metrics(project.id, instance.environmentId, instance.serviceId, Number(hours)),
    [instance.id, hours],
  )
  const deploymentId = instance.latestDeployment?.id
  const { data: http } = useLoad(async () => (deploymentId ? api.httpLogs(deploymentId, { limit: 500 }) : []), [deploymentId])
  useInterval(() => void reload(), 60_000, s.visible)

  const rate = errorRate((http ?? []).map((h) => h.httpStatus))
  const slow = (http ?? []).map((h) => h.totalDuration).sort((a, b) => a - b)
  const p95 = slow.length ? slow[Math.min(slow.length - 1, Math.floor(slow.length * 0.95))] : undefined

  return (
    <div className="rw-stack">
      <div className="rw-row">
        <Tabs size="sm" variant="pills" value={hours} onChange={setHours} items={RANGES} />
        {loading && <Loading label="" />}
      </div>
      <ErrorLine error={error} onRetry={() => void reload()} />
      <div className="rw-cards">
        {CARDS.map(({ m, label, tone }) => {
          const values = seriesOf(data ?? [], m)
          const last = values[values.length - 1]
          const max = values.length ? Math.max(...values) : undefined
          return (
            <div key={m} className="rw-card rw-static">
              <div className="rw-card-head">
                <span>{label}</span>
                <strong>{formatMetric(m, last)}</strong>
              </div>
              <Spark values={values} tone={tone} />
              <div className="rw-card-sub">peak {formatMetric(m, max)}</div>
            </div>
          )
        })}
        <div className="rw-card rw-static">
          <div className="rw-card-head">
            <span>HTTP (last {rate.total} requests)</span>
            <strong className={rate.pct > 5 ? 'rw-text-error' : undefined}>{rate.total ? `${rate.pct}% errors` : '—'}</strong>
          </div>
          <div className="rw-card-sub">
            {rate.errors} errors{p95 !== undefined ? ` · p95 ${p95} ms` : ''}
          </div>
        </div>
      </div>
    </div>
  )
}
