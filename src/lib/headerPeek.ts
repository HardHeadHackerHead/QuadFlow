/**
 * Hidden pane headers (`overlay`, or `auto` while unfocused) slide in when the mouse comes near
 * the top of the pane: within {@link PEEK_DISTANCE} pixels, not only over the thin hover strip.
 * One document-level listener marks that pane with `qf-header-peek` (see index.css); nothing is
 * laid over the content, so clicks near the top still reach it. Panes whose content is an iframe
 * (sandboxed plugins) do not send mouse moves to this document: their hover strip still works.
 */
export const PEEK_DISTANCE = 44

const HIDDEN = '.mosaic-window.header-overlay, .mosaic-window.header-auto:not(.is-focused)'

let current: Element | null = null
let frame = 0
let installed = false

function set(next: Element | null) {
  if (next === current) return
  current?.classList.remove('qf-header-peek')
  next?.classList.add('qf-header-peek')
  current = next
}

export function installHeaderPeek(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  let last: MouseEvent | null = null
  document.addEventListener(
    'mousemove',
    (e) => {
      last = e
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const ev = last
        if (!ev) return
        const win = (ev.target as Element | null)?.closest?.(HIDDEN) ?? null
        if (!win) {
          // keep it while the mouse is on the shown header itself
          if (current && (ev.target as Element | null)?.closest?.('.mosaic-window') === current) return
          set(null)
          return
        }
        const top = win.getBoundingClientRect().top
        set(ev.clientY - top <= PEEK_DISTANCE ? win : null)
      })
    },
    { passive: true },
  )
  document.addEventListener('mouseleave', () => set(null))
}
