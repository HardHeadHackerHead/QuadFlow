/**
 * The composer footer's pills: permission mode (Claude Code), model, and the context ring.
 *
 * Mode: shown from the terminal's footer (`modeFromScreen`, polled), falling back to the
 * transcript's last recorded mode. Picking one presses Shift+Tab until the footer shows it (Alt+M
 * when Shift+Tab changes nothing on Windows) — never a blind count, since the cycle depends on
 * which modes are available.
 * Model: Claude Code switches with `/model <id>` (sent as a message); the pill shows the model of
 * the latest reply. Codex's `/model` is a picker in the terminal, so its pill only shows.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ModelInfo, PluginContext } from '@quadflow/plugin-api'
import type { TerminalWatch } from '../interaction/terminal'
import { renderScreen } from '../interaction/screen'
import { shortModel } from '../rows/specialFormat'
import { ALT_M, SHIFT_TAB } from './keys'
import { MODES, modeFromScreen, modeLabel, normalizeMode, type PermissionMode } from './mode'
import { contextFraction, formatTokens } from './footer'
import { Menu, useDismiss } from './Menu'
import { IconChevron, IconCpu, IconShield } from './icons'

const POLL_MS = 3000
const STEP_WAIT_MS = 1500
const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function screenMode(ctx: PluginContext, terminalId: string): Promise<PermissionMode | null> {
  try {
    return modeFromScreen(renderScreen(await ctx.terminals.readBuffer(terminalId, 48 * 1024)))
  } catch {
    return null
  }
}

export function ModePill(p: {
  ctx: PluginContext
  terminalId: string
  watch: TerminalWatch | null
  recorded: string | undefined
  /** An approval prompt is open: Shift+Tab would answer it. */
  blocked: boolean
  disabled: boolean
  notify: (text: string, tone: 'info' | 'error') => void
}) {
  const { ctx, terminalId } = p
  const [seen, setSeen] = useState<PermissionMode | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [pending, setPending] = useState<PermissionMode | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const busy = useRef(false)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, wrap, close)

  useEffect(() => {
    let alive = true
    const tick = async () => {
      if (busy.current || document.hidden) return
      const m = await screenMode(ctx, terminalId)
      if (alive && m) setSeen(m)
    }
    void tick()
    const t = setInterval(() => void tick(), POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [ctx, terminalId])

  const current: PermissionMode = seen ?? normalizeMode(p.recorded) ?? 'default'

  const waitChange = async (from: PermissionMode | null): Promise<PermissionMode | null> => {
    const end = Date.now() + STEP_WAIT_MS
    while (Date.now() < end) {
      await sleep(150)
      const m = await screenMode(ctx, terminalId)
      if (m && m !== from) return m
    }
    return from
  }

  const switchTo = async (target: PermissionMode) => {
    const watch = p.watch
    if (!watch || busy.current) return
    busy.current = true
    setPending(target)
    try {
      let cur = await screenMode(ctx, terminalId)
      if (cur === null) {
        p.notify('Cannot read the mode from the terminal — press Shift+Tab there to change it.', 'info')
        return
      }
      const start = cur
      let key = SHIFT_TAB
      for (let step = 0; step < 6 && cur !== target; step++) {
        await watch.write(key)
        const next = await waitChange(cur)
        if (next === cur) {
          if (step === 0 && key === SHIFT_TAB && isWindows) {
            key = ALT_M
            continue
          }
          p.notify('The mode did not change — press Shift+Tab in the terminal to change it.', 'info')
          break
        }
        cur = next
        setSeen(cur)
        if (cur === start) {
          p.notify(`${modeLabel(target)} mode is not available in this session.`, 'info')
          break
        }
      }
    } catch (e) {
      p.notify(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      busy.current = false
      setPending(null)
    }
  }

  const items = MODES.map((m) => ({ key: m.id, title: m.label, detail: m.hint, checked: m.id === current }))
  const label = pending ? `${modeLabel(pending)}…` : modeLabel(current)
  return (
    <div className="qf-ac__pillwrap" ref={wrap}>
      <button
        type="button"
        className={`qf-ac__cpill qf-ac__cpill--mode qf-ac__cpill--${current}${pending ? ' qf-ac__cpill--pending' : ''}`}
        disabled={p.disabled || p.blocked || !p.watch || pending !== null}
        onClick={() => {
          setActive(Math.max(0, MODES.findIndex((m) => m.id === current)))
          setOpen((o) => !o)
        }}
        title={p.blocked ? 'Answer the approval first' : `Permission mode: ${modeLabel(current)} (Shift+Tab in the terminal)`}
        data-testid="agent-chat-mode"
      >
        <IconShield />
        <span>{label}</span>
        <IconChevron />
      </button>
      {open && (
        <Menu
          className="qf-ac__menu--pill"
          heading="Permission mode"
          items={items}
          active={active}
          onHover={setActive}
          onPick={(i) => {
            setOpen(false)
            void switchTo(MODES[i].id)
          }}
        />
      )}
    </div>
  )
}

export function ModelPill(p: {
  providerId: string
  models: readonly ModelInfo[]
  current: string | undefined
  pending: string | null
  disabled: boolean
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, wrap, close)
  const canSwitch = p.providerId === 'claude-code' && p.models.length > 0
  const list = p.models.filter((m) => !m.deprecated)
  if (!p.current && !canSwitch) return null
  const label = p.pending ? `${p.pending}…` : p.current ? shortModel(p.current) : 'Model'
  const cur = p.current?.toLowerCase()
  return (
    <div className="qf-ac__pillwrap" ref={wrap}>
      <button
        type="button"
        className={`qf-ac__cpill${p.pending ? ' qf-ac__cpill--pending' : ''}${canSwitch ? '' : ' qf-ac__cpill--static'}`}
        disabled={p.disabled || (!canSwitch && !p.current)}
        onClick={() => canSwitch && setOpen((o) => !o)}
        title={canSwitch ? `Model: ${p.current ?? 'unknown'} — switch with /model` : `Model: ${p.current} (change it with /model in the terminal)`}
        data-testid="agent-chat-model"
      >
        <IconCpu />
        <span>{label}</span>
        {canSwitch && <IconChevron />}
      </button>
      {open && (
        <Menu
          className="qf-ac__menu--pill"
          heading="Model — sends /model"
          items={list.map((m) => ({
            key: m.id,
            title: m.label,
            detail: [m.kind === 'alias' ? m.id : m.shortLabel, m.contextWindow ? `${formatTokens(m.contextWindow)} context` : null].filter(Boolean).join(' · '),
            checked: !!cur && (m.id.toLowerCase() === cur || cur.startsWith(m.id.toLowerCase())),
          }))}
          active={active}
          onHover={setActive}
          onPick={(i) => {
            setOpen(false)
            p.onPick(list[i].id)
          }}
        />
      )}
    </div>
  )
}

/** A small ring filled to the context share of the latest request. */
export function ContextRing({ tokens, window }: { tokens: number | undefined; window: number | null }) {
  if (!tokens) return null
  const f = contextFraction(tokens, window)
  const title = window ? `Context: ${tokens.toLocaleString()} of ${window.toLocaleString()} tokens (${Math.round((f ?? 0) * 100)}%) — latest request` : `Context: ${tokens.toLocaleString()} tokens — latest request`
  const r = 6.5
  const c = 2 * Math.PI * r
  const tone = f === null ? '' : f >= 0.9 ? ' qf-ac__ring--high' : f >= 0.7 ? ' qf-ac__ring--warn' : ''
  return (
    <span className={`qf-ac__ring${tone}`} title={title} data-testid="agent-chat-context">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
        <circle cx="8" cy="8" r={r} className="qf-ac__ringtrack" />
        {f !== null && <circle cx="8" cy="8" r={r} className="qf-ac__ringfill" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 8 8)" />}
      </svg>
      <span className="qf-ac__ringtext">{f !== null ? `${Math.round(f * 100)}%` : formatTokens(tokens)}</span>
    </span>
  )
}
