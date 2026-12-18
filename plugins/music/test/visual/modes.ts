/**
 * Visual harness for the visualizer modes: each one runs through the real render pipeline on a
 * synthetic song (124 BPM kick, chords, hats, a quiet intro into a loud section) for a few
 * seconds, then the frame is left on screen for a screenshot. Built by build-modes.mjs.
 */
import type { AudioFrame } from '../../src/player'
import { ENGINES } from '../../src/viz/engines'
import { newSurface, renderFrame } from '../../src/viz/pipeline'

declare const COVER: string
declare const FRAMES: number
declare const ONLY: string[]

const pal = { accent: 'hsl(28 88% 62%)', accent2: 'hsl(205 80% 60%)', base: 'hsl(25 40% 7%)' }
const BEAT = 60 / 124

function song(t: number, f: AudioFrame, lastBeatIdx: { v: number }) {
  const section = 0.45 + 0.55 * Math.min(1, Math.max(0, (t % 8) / 3))
  const phase = (t % BEAT) / BEAT
  const kick = Math.exp(-phase * 10)
  const hat = Math.exp(-((t % (BEAT / 2)) / (BEAT / 2)) * 18)
  const chord = Math.floor(t / (BEAT * 4)) % 4
  const notes = [[40, 50, 60], [36, 45, 54], [44, 55, 66], [38, 48, 57]][chord]
  for (let i = 0; i < f.freq.length; i++) {
    let v = 0
    if (i < 14) v = (0.55 + 0.45 * kick) * (1 - i / 20)
    for (const n of notes) for (let h = 1; h <= 4; h++) v += Math.exp(-Math.abs(i - n * h) / 2.5) * (0.75 / h)
    if (i > 250 && i < 700) v += hat * 0.35 * (0.6 + 0.4 * Math.random())
    v += Math.random() * 0.06
    f.freq[i] = Math.min(255, v * 255 * section)
  }
  for (let i = 0; i < f.wave.length; i++) {
    const s = i / 44100
    let w = Math.sin(TAU55 * s) * kick * 0.6
    for (const n of notes) w += Math.sin(2 * Math.PI * n * 21.5 * s + n) * 0.12
    f.wave[i] = 128 + Math.max(-127, Math.min(127, w * 100 * section))
  }
  f.bass = (0.5 + 0.45 * kick) * section
  f.mid = 0.45 * section
  f.treble = (0.2 + hat * 0.3) * section
  const idx = Math.floor(t / BEAT)
  f.beat = idx !== lastBeatIdx.v
  lastBeatIdx.v = idx
  f.live = true
}
const TAU55 = 2 * Math.PI * 55

const cover = new Image()
cover.src = COVER
cover.onload = () => {
  const grid = document.getElementById('g')!
  for (const e of ENGINES.filter((x) => !ONLY.length || ONLY.includes(x.id))) {
    const fig = document.createElement('figure')
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 360
    const cap = document.createElement('figcaption')
    cap.textContent = e.name
    fig.append(c, cap)
    grid.append(fig)
    const s = newSurface()
    const f: AudioFrame = { freq: new Uint8Array(1024), wave: new Uint8Array(2048), bass: 0, mid: 0, treble: 0, beat: false, live: true }
    const lb = { v: -1 }
    const line = 'Quads Lab put the whole North in the game'
    for (let k = 0; k < FRAMES; k++) {
      const t = k / 30
      song(t, f, lb)
      renderFrame(c, s, e, { a: f, pal, t, dt: 1 / 30, cover, lyric: line, lyricNext: 'Shout to Bob, Linux native in the crate', lyricProgress: Math.min(1, (t % 4) / 3.5) })
    }
  }
  document.title = 'Visualizer modes'
}
