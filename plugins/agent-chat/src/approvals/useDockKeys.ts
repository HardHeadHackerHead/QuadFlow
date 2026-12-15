/**
 * Keyboard shortcuts for a dock panel while the chat has focus: digits pick options, Esc denies.
 * Only when the focus is inside this chat (`.qf-ac`) and not in a text field that has text — so
 * typing a message is never hijacked, but "1" in the empty composer answers like in the terminal.
 */
import { useEffect, useRef, type RefObject } from 'react'

const editable = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|)$/i.test((el as HTMLInputElement).type)))

export function useDockKeys(ref: RefObject<HTMLElement | null>, enabled: boolean, onKey: (key: string, e: KeyboardEvent) => boolean) {
  const cb = useRef(onKey)
  cb.current = onKey
  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      const el = ref.current
      const root = el?.closest('.qf-ac')
      const target = e.target instanceof Element ? e.target : null
      if (!el || !root || !target || !root.contains(target)) return
      // Fields of the panel itself handle their own keys.
      if (el.contains(target) && editable(target)) return
      if (editable(target) && target.value !== '') return
      if (target.closest('[contenteditable="true"]')) return
      if (cb.current(e.key, e)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [ref, enabled])
}
