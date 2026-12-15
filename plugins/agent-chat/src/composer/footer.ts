/**
 * The composer footer's derived state: the one send button, the context ring, the model match.
 * Pure (unit-tested).
 */

/**
 * The send button's job right now:
 * - `send`: idle with text — type it and press Enter;
 * - `stop`: the agent works and the composer is empty — Esc;
 * - `queue`: the agent works and there is text — the CLI queues it (Ctrl+Enter sends it now);
 * - `idle`: nothing to send (disabled).
 */
export type SendAction = 'send' | 'stop' | 'queue' | 'idle'

export function sendAction(o: { hasContent: boolean; working: boolean; disabled: boolean }): SendAction {
  if (o.disabled) return 'idle'
  if (o.working) return o.hasContent ? 'queue' : 'stop'
  return o.hasContent ? 'send' : 'idle'
}

export interface ModelLike {
  id: string
  label: string
  shortLabel: string | null
  contextWindow: number | null
}

const bare = (s: string) => s.toLowerCase().replace(/\[1m\]$/, '').replace(/-\d{8}$/, '')

/** The catalog entry for the model a transcript names (exact id, then id without a date / `[1m]`). */
export function matchModel<M extends ModelLike>(model: string | undefined, models: readonly M[]): M | null {
  if (!model) return null
  const m = model.toLowerCase()
  return models.find((x) => x.id.toLowerCase() === m) ?? models.find((x) => bare(x.id) === bare(model)) ?? null
}

/** Context use for the ring: fraction 0..1, or null when the window is unknown. */
export function contextFraction(tokens: number | undefined, window: number | undefined | null): number | null {
  if (!tokens || !window || window <= 0) return null
  return Math.max(0, Math.min(1, tokens / window))
}

/** The window: the transcript's when it knows it (`[1m]` models), else the catalog's. */
export function contextWindowFor(metaWindow: number | undefined, model: string | undefined, models: readonly ModelLike[]): number | null {
  if (metaWindow) return metaWindow
  if (model && /\[1m\]$/i.test(model)) return 1_000_000
  return matchModel(model, models)?.contextWindow ?? null
}

/** "42k", "1.2M". */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(n)
}

/** Placeholder of the composer. */
export function placeholderFor(o: { agent: string; exited: boolean; unreachable: string | null; working: boolean; editingQueue: boolean }): string {
  if (o.exited) return "The agent's terminal has exited."
  if (o.unreachable) return `Cannot reach the terminal (${o.unreachable}).`
  if (o.editingQueue) return 'Edit the queued messages — Enter queues them again'
  if (o.working) return `${o.agent} is working — type to queue a message`
  return `Message ${o.agent} — @ to mention files, / for commands`
}
