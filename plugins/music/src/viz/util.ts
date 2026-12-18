/** Shared types and helpers of the visualizer modes. */
import type { AudioFrame } from '../player'
import type { Palette } from '../colors'

export interface DrawInput {
  g: CanvasRenderingContext2D
  W: number
  H: number
  a: AudioFrame
  pal: Palette
  /** Seconds since the visualizer started. */
  t: number
  /** Seconds since the last frame. */
  dt: number
  cover: HTMLImageElement | null
  /** The lyric line being sung (or the song title when there is none). */
  lyric: string
  /** The next lyric line ('' when none). */
  lyricNext: string
  /** 0…1 through the current line (estimated when the lyrics have no timestamps). */
  lyricProgress: number
  /** 1 on a beat, decaying to 0 over about a quarter second. */
  kick: number
  /** Smoothed overall loudness, 0…1. */
  energy: number
}

export interface Engine {
  id: string
  name: string
  /** Render resolution relative to the display (feedback effects look better, and run faster, low). */
  scale: number
  /** Glow added on top (0 = none). Default 0.35. */
  bloom?: number
  /** Darken the corners. Default true. */
  vignette?: boolean
  /** Zoom the frame a little on each beat. Default true. */
  punch?: boolean
  draw(d: DrawInput, state: Record<string, unknown>): void
}

export type St = Record<string, unknown>

export const TAU = Math.PI * 2

/** Spectrum value of band `i` of `n`, log-spaced over the useful range. */
export function band(freq: Uint8Array, i: number, n: number): number {
  const top = freq.length * 0.72
  const lo = Math.floor(Math.pow(top, i / n))
  const hi = Math.max(lo + 1, Math.floor(Math.pow(top, (i + 1) / n)))
  let m = 0
  for (let k = lo; k < hi && k < freq.length; k++) m = Math.max(m, freq[k])
  // lift the highs a little: they are quieter in music
  return Math.min(1, (m / 255) * (0.85 + 0.35 * (i / n)))
}

/**
 * `n` spectrum bands with a fast attack and a slow release, kept in `st[key]`; returns the values.
 * `peaks` (optional) hold the falling peak caps.
 */
export function bands(st: St, key: string, freq: Uint8Array, n: number, dt: number, release = 2.2): Float32Array {
  let v = st[key] as Float32Array | undefined
  if (!v || v.length !== n) v = st[key] = new Float32Array(n)
  for (let i = 0; i < n; i++) v[i] = Math.max(band(freq, i, n), v[i] - dt * release)
  return v
}

export function fade(g: CanvasRenderingContext2D, W: number, H: number, color: string, alpha: number) {
  g.globalCompositeOperation = 'source-over'
  g.globalAlpha = alpha
  g.fillStyle = color
  g.fillRect(0, 0, W, H)
  g.globalAlpha = 1
}

/** A canvas kept in `st[key]`, resized to w×h (cleared when resized). */
export function buffer(st: St, key: string, w: number, h: number): HTMLCanvasElement {
  let b = st[key] as HTMLCanvasElement | undefined
  if (!b || b.width !== w || b.height !== h) {
    b = st[key] = document.createElement('canvas')
    b.width = Math.max(1, w)
    b.height = Math.max(1, h)
  }
  return b
}

const rgbCache = new Map<string, [number, number, number]>()
/** [r, g, b] of any CSS color. */
export function toRgb(color: string): [number, number, number] {
  const hit = rgbCache.get(color)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = c.height = 1
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = color
  g.fillRect(0, 0, 1, 1)
  const d = g.getImageData(0, 0, 1, 1).data
  const v: [number, number, number] = [d[0], d[1], d[2]]
  rgbCache.set(color, v)
  return v
}

/** `color` with alpha `a`. */
export function rgba(color: string, a: number): string {
  const [r, g, b] = toRgb(color)
  return `rgba(${r},${g},${b},${a})`
}

/** Mix two colors: 0 = a, 1 = b. */
export function mix(a: string, b: string, t: number, alpha = 1): string {
  const x = toRgb(a)
  const y = toRgb(b)
  const k = Math.max(0, Math.min(1, t))
  return `rgba(${Math.round(x[0] + (y[0] - x[0]) * k)},${Math.round(x[1] + (y[1] - x[1]) * k)},${Math.round(x[2] + (y[2] - x[2]) * k)},${alpha})`
}

/** A 256-entry RGB lookup through the given color stops. */
export function lut(stops: string[]): Uint8Array {
  const cs = stops.map(toRgb)
  const out = new Uint8Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (cs.length - 1)
    const k = Math.min(cs.length - 2, Math.floor(p))
    const f = p - k
    for (let c = 0; c < 3; c++) out[i * 3 + c] = cs[k][c] + (cs[k + 1][c] - cs[k][c]) * f
  }
  return out
}

/** A deterministic pseudo-random generator (for layouts that must not flicker). */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export const ease = (t: number) => t * t * (3 - 2 * t)
