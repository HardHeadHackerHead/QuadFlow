/**
 * Up / Down in the composer: recall earlier prompts of the session, like the CLI's history. Pure
 * (unit-tested).
 */

/** The prompts you sent, oldest first: user messages and slash commands, no duplicates in a row. */
export function promptHistory(items: readonly { kind: string; text?: string; name?: string; args?: string }[]): string[] {
  const out: string[] = []
  for (const it of items) {
    let t: string | null = null
    if (it.kind === 'user' && it.text?.trim()) t = it.text
    else if (it.kind === 'command' && it.name) t = `${it.name.startsWith('/') ? it.name : `/${it.name}`}${it.args ? ` ${it.args}` : ''}`
    if (t !== null && out[out.length - 1] !== t) out.push(t)
  }
  return out
}

/** Where the browsing is: `index` into the history (`null` = not browsing) and the draft it left. */
export interface HistoryCursor {
  index: number | null
  draft: string
}

export const NOT_BROWSING: HistoryCursor = { index: null, draft: '' }

/**
 * One step back (`-1`, Up) or forward (`+1`, Down). Returns the new cursor and the text to show,
 * or null when there is nowhere to go.
 */
export function stepHistory(history: readonly string[], cur: HistoryCursor, dir: -1 | 1, currentText: string): { cursor: HistoryCursor; text: string } | null {
  if (cur.index === null) {
    if (dir === 1 || history.length === 0) return null
    const index = history.length - 1
    return { cursor: { index, draft: currentText }, text: history[index] }
  }
  const index = cur.index + dir
  if (index < 0) return null
  if (index >= history.length) return { cursor: NOT_BROWSING, text: cur.draft }
  return { cursor: { index, draft: cur.draft }, text: history[index] }
}

/** Is the caret on the first (Up) or last (Down) line, where the arrow leaves the text? */
export function caretAtEdge(text: string, caret: number, dir: -1 | 1): boolean {
  return dir === -1 ? !text.slice(0, caret).includes('\n') : !text.slice(caret).includes('\n')
}
