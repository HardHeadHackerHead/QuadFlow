/** Colors from cover art: an accent, a second accent and a dark base, for the theme of the player. */
export interface Palette {
  accent: string
  accent2: string
  base: string
}

export const DEFAULT_PALETTE: Palette = { accent: 'hsl(272 85% 66%)', accent2: 'hsl(190 90% 58%)', base: 'hsl(265 45% 7%)' }

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`

/**
 * Palette from RGBA pixels (a small downscaled cover): hues are binned, weighted by how vivid a
 * pixel is; the two strongest distinct hues become the accents, lifted to stay readable on dark.
 */
export function pickPalette(px: Uint8ClampedArray | number[]): Palette {
  const BINS = 24
  const weight = new Array<number>(BINS).fill(0)
  const sat = new Array<number>(BINS).fill(0)
  let total = 0
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue
    const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2])
    const w = s * s * (1 - Math.abs(l - 0.5) * 1.6)
    if (w <= 0.02) continue
    const b = Math.floor(h / (360 / BINS)) % BINS
    weight[b] += w
    sat[b] += s * w
    total += w
  }
  if (total < 0.5) return DEFAULT_PALETTE
  const order = weight.map((w, i) => [w, i] as const).sort((a, b) => b[0] - a[0])
  const hueOf = (b: number) => (b + 0.5) * (360 / BINS)
  const first = order[0][1]
  const h1 = hueOf(first)
  const second = order.find(([w, b]) => w > 0 && Math.min(Math.abs(hueOf(b) - h1), 360 - Math.abs(hueOf(b) - h1)) >= 45)
  const h2 = second ? hueOf(second[1]) : (h1 + 50) % 360
  const s1 = Math.max(0.6, Math.min(0.95, sat[first] / weight[first] + 0.15))
  return { accent: hsl(h1, s1, 0.64), accent2: hsl(h2, Math.max(0.6, s1 - 0.05), 0.6), base: hsl(h1, 0.4, 0.07) }
}
