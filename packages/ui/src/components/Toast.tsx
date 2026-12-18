import { useSyncExternalStore, type CSSProperties } from 'react'
import { getUiBridge, type ToastAction, type ToastKind, type ToastOptions } from '../host'
import { cx } from '../utils'
import { Icon } from '../icons/Icon'
import { Portal } from './Floating'

interface ToastEntry extends ToastOptions {
  /** `id`, or an automatic key. */
  key: string
  /** Bumped when the toast is shown again under the same id (restarts its countdown). */
  seq: number
  /** The duration the countdown animates over (ms; 0 = sticky). */
  ms: number
  paused?: boolean
}

let toasts: ToastEntry[] = []
let nextKey = 1
const subs = new Set<() => void>()
const notify = () => subs.forEach((s) => s())

interface Timer {
  handle: number
  endsAt: number
  remaining: number
}
const timers = new Map<string, Timer>()

/** The most toasts on screen at once; older ones leave first. */
const MAX_VISIBLE = 5

function clearTimer(key: string) {
  const t = timers.get(key)
  if (t) window.clearTimeout(t.handle)
  timers.delete(key)
}

function schedule(key: string, ms: number) {
  clearTimer(key)
  if (ms <= 0) return
  timers.set(key, { handle: window.setTimeout(() => dismiss(key), ms), endsAt: Date.now() + ms, remaining: ms })
}

function dismiss(key: string) {
  clearTimer(key)
  toasts = toasts.filter((t) => t.key !== key)
  notify()
}

function setPaused(key: string, paused: boolean) {
  const entry = toasts.find((t) => t.key === key)
  if (!entry || !!entry.paused === paused) return
  const timer = timers.get(key)
  if (paused && timer) {
    window.clearTimeout(timer.handle)
    timer.remaining = Math.max(0, timer.endsAt - Date.now())
  } else if (!paused && timer) {
    timer.endsAt = Date.now() + timer.remaining
    timer.handle = window.setTimeout(() => dismiss(key), timer.remaining)
  }
  toasts = toasts.map((t) => (t.key === key ? { ...t, paused } : t))
  notify()
}

const hasButtons = (o: ToastOptions) => !!o.action || !!o.actions?.length

/**
 * Show a toast. Routed to the host's toast renderer when one was configured
 * via `configureUi({ toast })` (the shell / sandbox RPC), otherwise rendered
 * by the kit's own `<Toaster />`. With an `id`, showing it again updates the
 * same card in place.
 */
export function toast(t: ToastOptions | string): void {
  const opts = typeof t === 'string' ? { message: t } : t
  const host = getUiBridge().toast
  if (host) {
    host(opts)
    return
  }
  const ms = opts.duration ?? (hasButtons(opts) ? 6000 : 4000)
  const key = opts.id ?? `auto-${nextKey++}`
  const existing = toasts.find((x) => x.key === key)
  if (existing) {
    toasts = toasts.map((x) => (x.key === key ? { ...opts, key, seq: x.seq + 1, ms, paused: false } : x))
  } else {
    toasts = [...toasts, { ...opts, key, seq: 0, ms }]
    while (toasts.length > MAX_VISIBLE) {
      clearTimer(toasts[0].key)
      toasts = toasts.slice(1)
    }
  }
  notify()
  schedule(key, ms)
}

/** Close the toast shown with this `id` (no-op when it is gone). */
export function dismissToast(id: string): void {
  const host = getUiBridge().dismissToast
  if (host) {
    host(id)
    return
  }
  dismiss(id)
}

const ICON: Record<ToastKind, string> = { info: 'info', success: 'success', warning: 'warning', error: 'error' }
const KIND_COLOR: Record<ToastKind, string> = {
  info: 'rgb(var(--qf-secondary))',
  success: 'rgb(var(--qf-success))',
  warning: 'rgb(var(--qf-warning))',
  error: 'rgb(var(--qf-error))',
}

export interface ToastViewProps extends ToastOptions {
  onDismiss?: () => void
  className?: string
  /** Countdown length in ms (the Toaster passes the toast's duration). */
  countdownMs?: number
  /** Countdown paused (hover). */
  paused?: boolean
  /** Changes restart the countdown. */
  seq?: number
  onHover?: (hovering: boolean) => void
}

/** A single toast card (also usable by a host renderer). */
export function ToastView(props: ToastViewProps) {
  const { title, message, kind = 'info', variant = 'default', onDismiss, className, onHover } = props
  const accent = props.accent ?? KIND_COLOR[kind]
  const accent2 = props.accent2 ?? accent
  const media = variant === 'media'
  const buttons: ToastAction[] = [
    ...(props.action ? [{ ...props.action, primary: !props.actions?.length }] : []),
    ...(props.actions ?? []),
  ].slice(0, 4)
  const click = (a: ToastAction) => (e: { stopPropagation(): void }) => {
    e.stopPropagation()
    a.onClick()
    if (!a.keepOpen) onDismiss?.()
  }
  const style = {
    '--toast-accent': accent,
    '--toast-accent2': accent2,
    animation: 'qf-toast-in 380ms cubic-bezier(0.2, 0.9, 0.2, 1) both',
    ...(media
      ? {
          background: `linear-gradient(135deg, color-mix(in srgb, ${accent2} 16%, rgb(var(--qf-bg-elevated))), color-mix(in srgb, ${accent} 30%, rgb(var(--qf-bg-elevated))))`,
          boxShadow: `0 18px 50px -14px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.07), 0 0 46px -14px ${accent}`,
        }
      : {}),
  } as CSSProperties
  const showCountdown = props.countdown && (props.countdownMs ?? 0) > 0
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cx(
        'qf-toast group pointer-events-auto relative flex items-center overflow-hidden text-qf-text',
        media
          ? 'w-[23rem] gap-3 rounded-2xl p-2.5 pr-3'
          : 'w-[22rem] items-start gap-3 rounded-xl border border-qf-border bg-qf-bg-elevated p-3 pl-4 shadow-2xl shadow-black/40',
        props.onClick && 'cursor-pointer',
        className,
      )}
      style={style}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      onClick={
        props.onClick
          ? () => {
              props.onClick!()
              onDismiss?.()
            }
          : undefined
      }
    >
      {!media && <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: `linear-gradient(${accent}, ${accent2})` }} />}

      {props.image ? (
        <img
          src={props.image}
          alt=""
          draggable={false}
          className={cx(
            'qf-toast-art shrink-0 object-cover shadow-lg shadow-black/40',
            media ? 'h-16 w-16' : 'mt-0.5 h-10 w-10',
            props.imageShape === 'round' ? 'rounded-full' : media ? 'rounded-xl' : 'rounded-lg',
          )}
          style={media ? { animation: 'qf-toast-art 600ms cubic-bezier(0.2, 0.9, 0.2, 1)' } : undefined}
        />
      ) : (
        <span
          className={cx('grid shrink-0 place-items-center rounded-full', media ? 'h-12 w-12' : 'mt-0.5 h-7 w-7')}
          style={{ color: accent, background: `color-mix(in srgb, ${accent} 16%, transparent)` }}
        >
          <Icon name={props.icon ?? ICON[kind]} className={media ? 'h-6 w-6' : 'h-4 w-4'} />
        </span>
      )}

      <div className="min-w-0 flex-1">
        {props.label && (
          <div className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>
            {props.label}
          </div>
        )}
        {title && <div className={cx('truncate font-semibold', media ? 'text-[15px]' : 'text-sm')}>{title}</div>}
        {props.subtitle && <div className="truncate text-xs text-qf-text/80">{props.subtitle}</div>}
        {message && <div className={cx('text-xs text-qf-text-muted', media && 'truncate')}>{message}</div>}
        {!media && buttons.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {buttons.map((a, i) => (
              <button
                key={i}
                type="button"
                title={a.label}
                aria-label={a.label}
                onClick={click(a)}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  a.primary ? 'text-white hover:brightness-110' : 'bg-qf-text/5 text-qf-text hover:bg-qf-text/10',
                )}
                style={a.primary ? { background: accent } : undefined}
              >
                {a.icon && <Icon name={a.icon} className="h-3.5 w-3.5" />}
                {!a.iconOnly && a.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {media && buttons.length > 0 && (
        <div className="flex shrink-0 items-center gap-1">
          {buttons.map((a, i) => (
            <button
              key={i}
              type="button"
              title={a.label}
              aria-label={a.label}
              onClick={click(a)}
              className={cx(
                'grid h-8 w-8 place-items-center rounded-full transition-colors',
                a.primary ? 'bg-qf-text text-qf-bg hover:opacity-90' : 'bg-qf-text/10 text-qf-text hover:bg-qf-text/20',
              )}
            >
              <Icon name={a.icon ?? 'play'} className="h-4 w-4" />
            </button>
          ))}
        </div>
      )}

      {onDismiss && props.dismissible !== false && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={(e) => {
            e.stopPropagation()
            onDismiss()
          }}
          className={cx(
            'shrink-0 text-qf-text-muted hover:text-qf-text',
            media && 'absolute right-1.5 top-1.5 rounded-full bg-qf-bg/60 p-0.5 opacity-0 transition-opacity group-hover:opacity-100',
          )}
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      )}

      {typeof props.progress === 'number' && (
        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-qf-text/10">
          <div
            className="h-full transition-[width] duration-300"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, props.progress)) * 100)}%`, background: `linear-gradient(90deg, ${accent}, ${accent2})` }}
          />
        </div>
      )}
      {showCountdown && typeof props.progress !== 'number' && (
        <div
          key={props.seq}
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-[3px] origin-left"
          style={{
            background: `linear-gradient(90deg, ${accent}, ${accent2})`,
            animation: `qf-toast-countdown ${props.countdownMs}ms linear forwards`,
            animationPlayState: props.paused ? 'paused' : 'running',
          }}
        />
      )}
    </div>
  )
}

const subscribe = (cb: () => void) => {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}

/** Renders kit toasts (bottom-right). Mount once if no host toast renderer is configured. */
export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => toasts, () => toasts)
  if (!list.length) return null
  return (
    <Portal>
      <div className="pointer-events-none fixed bottom-4 right-4 z-[1100] flex flex-col items-end gap-2">
        {list.map(({ key, ...t }) => (
          <ToastView
            key={key}
            {...t}
            countdownMs={t.ms}
            onHover={(h) => setPaused(key, h)}
            onDismiss={() => dismiss(key)}
          />
        ))}
      </div>
    </Portal>
  )
}
