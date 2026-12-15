/**
 * Put text into a terminal's chat composer from elsewhere in the chat (Edit & resend, rewind),
 * without a reference to the composer: `ComposerArea` listens for its terminal.
 */
type Listener = (text: string) => void

const listeners = new Map<string, Set<Listener>>()

export const composerBus = {
  /** Replace the composer's text with `text` and focus it. False when no composer listens. */
  prefill(terminalId: string, text: string): boolean {
    const set = listeners.get(terminalId)
    if (!set || set.size === 0) return false
    for (const l of set) l(text)
    return true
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
