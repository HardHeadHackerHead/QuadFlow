import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, Spinner } from '@quadflow/ui'
import { errorText } from '../api'
import { paced, useRailway } from '../store'
import { sparkPath, statusLabel, statusTone, type Tone } from '../model'
import type { DeploymentStatus } from '../types'

export function Ic({ name, title }: { name: string; title?: string }) {
  return <Icon name={name} className="rw-ic" label={title} />
}

export function Dot({ tone, title }: { tone: Tone; title?: string }) {
  return <span className={`rw-dot rw-tone-${tone}`} title={title} aria-hidden={title ? undefined : true} />
}

export function StatusPill({ status }: { status: DeploymentStatus | null | undefined }) {
  const tone = statusTone(status)
  return (
    <span className={`rw-pill rw-tone-${tone}`}>
      <span className={`rw-dot rw-tone-${tone}${tone === 'primary' ? ' rw-pulse' : ''}`} />
      {statusLabel(status)}
    </span>
  )
}

export function ErrorLine({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null
  return (
    <div className="rw-error" role="alert">
      <Ic name="warning" />
      <span>{error}</span>
      {onRetry && (
        <button type="button" className="rw-link" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="rw-loading">
      <Spinner size="sm" /> {label}
    </div>
  )
}

export function Spark({ values, tone = 'primary', height = 36 }: { values: number[]; tone?: Tone; height?: number }) {
  const w = 240
  const d = sparkPath(values, w, height)
  return (
    <svg className={`rw-spark rw-tone-${tone}`} viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {d && <path d={`${d} L${w},${height} L0,${height} Z`} className="rw-spark-fill" />}
      {d && <path d={d} className="rw-spark-line" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

export function Section({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rw-section">
      <header className="rw-section-head">
        <h3>{title}</h3>
        {actions && <div className="rw-row">{actions}</div>}
      </header>
      {children}
    </section>
  )
}

/** Loads `fn` on mount and when `deps` change; `reload()` reloads, keeping the old data while it runs. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; loading: boolean; reload: () => Promise<void> } {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const reload = useCallback(async () => {
    const my = ++seq.current
    setLoading(true)
    try {
      const v = await fnRef.current()
      if (my === seq.current) {
        setData(v)
        setError(null)
      }
    } catch (e) {
      if (my === seq.current) setError(errorText(e))
    } finally {
      if (my === seq.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    setData(undefined)
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, error, loading, reload }
}

/**
 * Runs `fn` every `ms` while `active`. The interval stretches when Railway's hourly API budget runs
 * low (see `paced`).
 */
export function useInterval(fn: () => void, ms: number, active: boolean) {
  const ref = useRef(fn)
  ref.current = fn
  const every = useRailway((s) => paced(ms, s.rate))
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => ref.current(), every)
    return () => clearInterval(t)
  }, [every, active])
}

/** Runs an action with a busy flag and an error message. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(null)
    }
  }, [])
  return { busy, error, setError, run }
}

export function fmtTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
