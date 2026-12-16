/**
 * Put text into a terminal's chat composer from elsewhere in the chat (Edit & resend, rewind),
 * without a reference to the composer: `ComposerArea` listens for its terminal.
 */
type Listener = (text: string, mode: 'replace' | 'insert') => void

const listeners = new Map<string, Set<Listener>>()

export const composerBus = {
  /** Replace the composer's text with `text` and focus it. False when no composer listens. */
  prefill(terminalId: string, text: string): boolean {
    const set = listeners.get(terminalId)
    if (!set || set.size === 0) return false
    for (const l of set) l(text, 'replace')
    return true
  },
  /** Add `text` after what is typed (a pointer to a page's answer). Never sends. False when no composer listens. */
  insert(terminalId: string, text: string): boolean {
    const set = listeners.get(terminalId)
    if (!set || set.size === 0) return false
    for (const l of set) l(text, 'insert')
    return true
  },
  /** Does a composer listen for this terminal (is "Tell the agent" possible)? */
  has(terminalId: string): boolean {
    return (listeners.get(terminalId)?.size ?? 0) > 0
  },
  onPrefill(terminalId: string, l: Listener): () => void {
    let set = listeners.get(terminalId)
    if (!set) listeners.set(terminalId, (set = new Set()))
    set.add(l)
    return () => {
      set!.delete(l)
      if (set!.size === 0) listeners.delete(terminalId)
    }
  },
}
