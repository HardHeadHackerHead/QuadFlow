/**
 * Renders one frame of a mode: the mode draws into its own (persistent, possibly low-res) work
 * canvas; the display canvas gets that frame scaled up, a beat punch-in, a soft glow (a blurred,
 * downscaled copy added on top) and a vignette.
 */
import type { AudioFrame } from '../player'
import type { Palette } from '../colors'
import type { Engine, St } from './util'

export interface Surface {
  work: HTMLCanvasElement
  glow: HTMLCanvasElement
  state: St
  kick: number
  energy: number
  vignette: CanvasGradient | null
  vigKey: string
}

export function newSurface(): Surface {
  return { work: document.createElement('canvas'), glow: document.createElement('canvas'), state: {}, kick: 0, energy: 0, vignette: null, vigKey: '' }
}

export interface FrameInput {
  a: AudioFrame
  pal: Palette
  t: number
  dt: number
  cover: HTMLImageElement | null
  lyric: string
  lyricNext: string
  lyricProgress: number
}

export function renderFrame(display: HTMLCanvasElement, s: Surface, engine: Engine, f: FrameInput): void {
  const D = display.getContext('2d')!
  const DW = display.width
  const DH = display.height
  const ww = Math.max(1, Math.round(DW * engine.scale))
  const wh = Math.max(1, Math.round(DH * engine.scale))
  if (s.work.width !== ww || s.work.height !== wh) {
    s.work.width = ww
    s.work.height = wh
    for (const k of Object.keys(s.state)) delete s.state[k]
    const g0 = s.work.getContext('2d')!
    g0.fillStyle = '#000'
    g0.fillRect(0, 0, ww, wh)
  }
  s.kick = Math.max(f.a.beat ? 1 : 0, s.kick - f.dt * 3.5)
  const loud = Math.min(1, f.a.bass * 0.55 + f.a.mid * 0.35 + f.a.treble * 0.25)
  s.energy += (loud - s.energy) * Math.min(1, f.dt * 4)
  const g = s.work.getContext('2d')!
  g.save()
  engine.draw({ g, W: ww, H: wh, ...f, kick: s.kick, energy: s.energy }, s.state)
  g.restore()
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  g.shadowBlur = 0
  g.filter = 'none'

  // compose
  D.save()
  D.globalCompositeOperation = 'copy'
  D.imageSmoothingEnabled = true
  D.imageSmoothingQuality = 'high'
  const z = engine.punch === false ? 1 : 1 + s.kick * 0.018
  const zw = DW * z
  const zh = DH * z
  D.drawImage(s.work, (DW - zw) / 2, (DH - zh) / 2, zw, zh)
  D.globalCompositeOperation = 'source-over'
  const bloom = engine.bloom ?? 0.35
  if (bloom > 0) {
    const gw = Math.max(1, Math.round(DW / 6))
    const gh = Math.max(1, Math.round(DH / 6))
    if (s.glow.width !== gw || s.glow.height !== gh) {
      s.glow.width = gw
      s.glow.height = gh
    }
    const G = s.glow.getContext('2d')!
    G.globalCompositeOperation = 'copy'
    G.filter = 'blur(3px)'
    G.drawImage(s.work, 0, 0, gw, gh)
    G.filter = 'none'
    D.globalCompositeOperation = 'lighter'
    D.globalAlpha = bloom * (0.8 + s.kick * 0.5)
    D.drawImage(s.glow, 0, 0, DW, DH)
    D.globalAlpha = 1
    D.globalCompositeOperation = 'source-over'
  }
  if (engine.vignette !== false) {
    const key = `${DW}x${DH}`
    if (s.vigKey !== key || !s.vignette) {
      const v = D.createRadialGradient(DW / 2, DH / 2, Math.min(DW, DH) * 0.35, DW / 2, DH / 2, Math.hypot(DW, DH) * 0.62)
      v.addColorStop(0, 'rgba(0,0,0,0)')
      v.addColorStop(1, 'rgba(0,0,0,0.6)')
      s.vignette = v
      s.vigKey = key
    }
    D.fillStyle = s.vignette
    D.fillRect(0, 0, DW, DH)
  }
  D.restore()
}
