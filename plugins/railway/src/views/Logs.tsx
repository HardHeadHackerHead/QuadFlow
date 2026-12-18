import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Select } from '@quadflow/ui'
import { errorText, railway } from '../api'
import { deploymentTitle, errorRate, httpStatusTone, isActive, mergeLogs, relativeTime, severityTone } from '../model'
import type { LogKind } from '../nav'
import type { HttpLogLine, LogLine } from '../types'
import { ErrorLine, fmtTime, Loading, useInterval, useLoad } from './common'
import type { ServiceCtx } from './ServiceView'

const FOLLOW_MS = 10 * 60_000

const KINDS: { value: LogKind; label: string }[] = [
  { value: 'deploy', label: 'Deploy logs' },
  { value: 'build', label: 'Build logs' },
  { value: 'http', label: 'HTTP logs' },
]

export function Logs({ s }: { s: ServiceCtx }) {
  const { ctx, project, instance, route, go } = s
  const api = railway(ctx)
  const kind: LogKind = route.logKind ?? 'deploy'
  const { data: deployments } = useLoad(() => api.deployments(project.id, instance.environmentId, instance.serviceId, 15), [instance.id])
  const deploymentId = route.deploymentId ?? instance.latestDeployment?.id ?? deployments?.[0]?.id
  const deployment = deployments?.find((d) => d.id === deploymentId) ?? (instance.latestDeployment?.id === deploymentId ? instance.latestDeployment : undefined)

  const [lines, setLines] = useState<LogLine[]>([])
  const [http, setHttp] = useState<HttpLogLine[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState('')
  const [applied, setApplied] = useState('')
  const [follow, setFollow] = useState(true)
  // Following stops by itself after 10 minutes, so a forgotten tab does not use the API budget.
  const [followUntil, setFollowUntil] = useState(() => Date.now() + FOLLOW_MS)
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)

  const fetchPage = async (initial: boolean) => {
    if (!deploymentId) return
    try {
      if (kind === 'http') {
        const last = initial ? undefined : http[http.length - 1]?.timestamp
        const page = await api.httpLogs(deploymentId, { afterDate: last, filter: applied, limit: initial ? 200 : 100 })
        setHttp((old) => {
          if (initial) return [...page].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
          const seen = new Set(old.map((l) => l.requestId))
          return old.concat(page.filter((l) => !seen.has(l.requestId))).slice(-2000)
        })
      } else {
        const start = initial ? undefined : lines[lines.length - 1]?.timestamp
        const opts = { startDate: start, filter: applied }
        const page = kind === 'build' ? await api.buildLogs(deploymentId, opts) : await api.deploymentLogs(deploymentId, opts)
        setLines((old) => mergeLogs(initial ? [] : old, page))
      }
      setError(null)
    } catch (e) {
      setError(errorText(e))
    }
  }

  useEffect(() => {
    setLines([])
    setHttp([])
    setLoading(true)
    void fetchPage(true).finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deploymentId, kind, applied])

  // Build logs only grow while building; deploy and HTTP logs while the deployment runs.
  const live = !!deployment && (kind === 'build' ? isActive(deployment.status) : !['REMOVED', 'FAILED', 'SKIPPED'].includes(deployment.status))
  useInterval(
    () => {
      if (Date.now() > followUntil) {
        setFollow(false)
        return
      }
      void fetchPage(false)
    },
    5000,
    follow && live && s.visible && !loading,
  )

  useEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [lines, http])

  const rate = useMemo(() => errorRate(http.map((h) => h.httpStatus)), [http])

  const copy = async () => {
    const text = kind === 'http' ? http.map((h) => `${h.timestamp} ${h.method} ${h.httpStatus} ${h.path} ${h.totalDuration}ms`).join('\n') : lines.map((l) => `${l.timestamp} ${l.message}`).join('\n')
    try {
      await ctx.clipboard.writeText(text)
      ctx.notifications.toast({ kind: 'success', title: 'Logs copied' })
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <div className="rw-stack rw-fill">
      <div className="rw-row rw-wrap">
        <Select size="sm" aria-label="Log type" value={kind} onChange={(k) => go({ ...route, logKind: k })} options={KINDS} />
        {deployments && deployments.length > 0 && (
          <Select
            size="sm"
            aria-label="Deployment"
            className="rw-grow-1"
            value={deploymentId ?? null}
            onChange={(id) => go({ ...route, deploymentId: id })}
            options={deployments.map((d) => ({ value: d.id, label: `${d.status.toLowerCase()} · ${deploymentTitle(d)} · ${relativeTime(d.createdAt)}` }))}
          />
        )}
        <form
          className="rw-row"
          onSubmit={(e) => {
            e.preventDefault()
            setApplied(filter.trim())
          }}
        >
          <Input
            size="sm"
            placeholder={kind === 'http' ? '@httpStatus:500, @path:/api' : 'Filter, e.g. error or @level:error'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter logs"
          />
        </form>
        <label className="rw-check">
          <input
            type="checkbox"
            checked={follow}
            onChange={(e) => {
              setFollow(e.target.checked)
              if (e.target.checked) {
                setFollowUntil(Date.now() + FOLLOW_MS)
                void fetchPage(false)
              }
            }}
          />{' '}
          Follow
        </label>
        <Button size="xs" variant="ghost" onClick={() => void copy()}>
          Copy
        </Button>
      </div>
      {kind === 'http' && http.length > 0 && (
        <div className="rw-muted">
          {rate.total} requests · <span className={rate.pct > 5 ? 'rw-text-error' : undefined}>{rate.pct}% errors</span>
        </div>
      )}
      <ErrorLine error={error} onRetry={() => void fetchPage(true)} />
      <div
        className="rw-log"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {loading && <Loading label="Loading logs…" />}
        {!loading && !deploymentId && <div className="rw-muted">No deployment yet.</div>}
        {!loading && deploymentId && (kind === 'http' ? http.length : lines.length) === 0 && <div className="rw-muted">No log lines{applied ? ' match the filter' : ''}.</div>}
        {kind === 'http'
          ? http.map((h) => (
              <div key={h.requestId} className="rw-log-line">
                <span className="rw-log-ts">{fmtTime(h.timestamp)}</span>
                <span className={`rw-log-code rw-text-${httpStatusTone(h.httpStatus)}`}>{h.httpStatus}</span>
                <span className="rw-log-method">{h.method}</span>
                <span className="rw-log-msg">{h.path}</span>
                <span className="rw-muted">{h.totalDuration} ms</span>
              </div>
            ))
          : lines.map((l, i) => (
              <div key={`${l.timestamp}-${i}`} className={`rw-log-line rw-sev-${severityTone(l.severity, l.message)}`}>
                <span className="rw-log-ts">{fmtTime(l.timestamp)}</span>
                <span className="rw-log-msg">{l.message}</span>
              </div>
            ))}
      </div>
    </div>
  )
}
