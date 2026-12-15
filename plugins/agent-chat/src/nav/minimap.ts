/**
 * The turn minimap's data: one entry per prompt with a preview of the prompt and the reply, and
 * where it sits in the list. Pure (unit-tested in `test/timeline.test.ts`).
 */
import type { ChatItem } from '../transcript.ts'
import type { Turn } from './turns.ts'

export interface MinimapEntry {
  turnId: string
  /** The prompt item. */
  itemId: string
  prompt: string
  /** The start of the turn's answer (or its latest text while it runs). */
  reply: string
  at: string | null
  state: Turn['state']
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

export function minimapEntries(items: readonly ChatItem[], turns: readonly Turn[]): MinimapEntry[] {
  const out: MinimapEntry[] = []
  for (const t of turns) {
    if (t.prompt < 0) continue
    const p = items[t.prompt]
    const prompt = p.kind === 'user' ? p.text || (p.images.length ? '(image)' : '') : p.kind === 'command' ? `${p.name} ${p.args}`.trim() : ''
    let reply = ''
    // The answer's start; without an answer (yet), the latest text of the turn.
    const order: number[] = []
    if (t.answer < t.end) for (let i = t.answer; i < t.end; i++) order.push(i)
    else for (let i = t.end - 1; i > t.prompt; i--) order.push(i)
    for (const i of order) {
      const it = items[i]
      if (it.kind === 'assistant') {
        reply = it.text
        break
      }
    }
    out.push({ turnId: t.id, itemId: p.id, prompt: clip(prompt, 240), reply: clip(reply.replace(/[#*`>_]+/g, ''), 240), at: p.at, state: t.state })
  }
  return out
}

/** Fraction (0..1) of `top` within `total`, clamped. */
export const fraction = (top: number, total: number) => (total > 0 ? Math.max(0, Math.min(1, top / total)) : 0)

/** The entry whose row is the last one starting at or above `y` (list coordinates). */
export function currentEntry(tops: readonly number[], y: number): number {
  let cur = -1
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= y) cur = i
    else break
  }
  return cur
}
