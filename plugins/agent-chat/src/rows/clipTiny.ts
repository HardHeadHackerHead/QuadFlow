/**
 * A box that scrolls sideways only for real: content that is wider than the box by a pixel or two
 * (sub-pixel layout rounding, a table border) would otherwise get a scrollbar that scrolls just
 * those pixels. While the overflow is that small, the box gets `data-clipx` and its CSS clips
 * instead of scrolling (`[data-clipx] { overflow-x: hidden }`); wider content scrolls as usual.
 */
import { useLayoutEffect, type RefObject } from 'react'

/** Overflow up to this many pixels is clipped rather than scrolled. */
export const TINY_OVERFLOW_PX = 2

/** Whether an overflow of `over` px (scrollWidth − clientWidth) is only rounding. */
export const tinyOverflow = (over: number) => over > 0 && over <= TINY_OVERFLOW_PX

export function useClipTinyOverflow(ref: RefObject<HTMLElement | null>, deps: readonly unknown[] = []) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => {
      const tiny = tinyOverflow(el.scrollWidth - el.clientWidth)
      if (tiny !== el.hasAttribute('data-clipx')) el.toggleAttribute('data-clipx', tiny)
    }
    check()
    if (typeof ResizeObserver === 'undefined') return
    // The box (the column changed) and its content (a table re-flowed, an image loaded).
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
