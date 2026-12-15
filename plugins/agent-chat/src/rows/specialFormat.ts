/** Number formatting for notices and the session header. Pure (unit-tested). */

/** 950 → "950", 12_345 → "12.3k", 128_000 → "128k", 1_200_000 → "1.2M". */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return ''
  const a = Math.abs(n)
  const fix = (v: number) => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10))
  if (a >= 1_000_000) return `${fix(n / 1_000_000)}M`
  if (a >= 1_000) return `${fix(n / 1_000)}k`
  return String(Math.round(n))
}

/** 850 → "850ms", 4_200 → "4.2s", 125_000 → "2m 05s". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${Math.round(s * 10) / 10}s`
  const whole = Math.round(s)
  const m = Math.floor(whole / 60)
  if (m < 60) return `${m}m ${String(whole % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** Context use for the header: "128k / 1M" when the window is known, else "128k tokens". */
export function formatContext(tokens: number | undefined, window: number | undefined): string | null {
  if (!tokens) return null
  if (window) return `${formatCount(tokens)} / ${formatCount(window)}`
  return `${formatCount(tokens)} tokens`
}

/** "claude-opus-4-5-20251101" → "opus-4-5"; other ids unchanged (minus a trailing date). */
export function shortModel(model: string): string {
  return model
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '')
    .replace(/\[1m\]$/i, ' (1M)')
}

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other'

/**
 * A model id or alias for people: "claude-sonnet-5-5" → Sonnet 5.5, "claude-opus-4-5-20251101" →
 * Opus 4.5, "sonnet" → Sonnet, "…[1m]" → "… · 1M". Other providers' ids stay as they are.
 */
export function modelInfo(model: string): { family: ModelFamily; label: string } {
  const big = /\[1m\]$/i.test(model)
  const id = model.replace(/\[1m\]$/i, '').trim()
  const m = /^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d{1,2}))?)?(?:-\d{8})?$/i.exec(id)
  if (!m) return { family: 'other', label: shortModel(model) }
  const family = m[1].toLowerCase() as ModelFamily
  const version = m[2] ? (m[3] ? `${m[2]}.${m[3]}` : m[2]) : ''
  const name = family[0].toUpperCase() + family.slice(1)
  return { family, label: `${name}${version ? ` ${version}` : ''}${big ? ' · 1M' : ''}` }
}

/** Whether `model` is the session's model (an alias like "opus" matches its family). */
export function sameModel(model: string, session: string | undefined): boolean {
  if (!session) return false
  const a = modelInfo(model)
  const b = modelInfo(session)
  if (a.label === b.label) return true
  return a.family !== 'other' && a.family === b.family && !/\d/.test(a.label)
}
