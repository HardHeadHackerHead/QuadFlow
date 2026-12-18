/** Lyric Rain, Life, Harmonograph, Ridges, Oscilloscope. */
import { TAU, band, bands, clamp, fade, mix, rgba, rng, type Engine } from './util'

// ---------------------------------------------------------------------------
// Lyric Rain: three layers of falling glyphs; some columns spell the line being sung.
// ---------------------------------------------------------------------------
const KANA = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789'
interface Col { y: number; speed: number; spell: string; pos: number; last: number }
interface Layer { size: number; cols: Col[]; alpha: number; speed: number }
export const matrix: Engine = {
  id: 'matrix',
  name: 'Lyric Rain',
  scale: 1,
  bloom: 0.55,
  draw({ g, W, H, a, pal, dt, lyric, energy }, st) {
    const base = Math.max(12, Math.round(Math.min(W, H) / 30))
    let layers = st.layers as Layer[] | undefined
    if (!layers || st.lw !== W || st.lh !== H) {
      st.lw = W
      st.lh = H
      layers = st.layers = [0.55, 0.78, 1].map((k) => {
        const size = Math.round(base * k)
        const n = Math.ceil(W / size)
        return { size, alpha: 0.35 + k * 0.6, speed: 0.6 + k * 0.6, cols: Array.from({ length: n }, () => ({ y: Math.random() * -H, speed: 0.6 + Math.random() * 0.8, spell: '', pos: 0, last: 0 })) }
      })
    }
    const words = lyric.replace(/[^\p{L}\p{N}]+/gu, '').toUpperCase()
    if (words && words !== st.lyric) {
      st.lyric = words
      const front = layers[2]
      for (let k = 0; k < 3; k++) {
        const c = front.cols[Math.floor(Math.random() * front.cols.length)]
        c.spell = words
        c.pos = 0
        c.y = -front.size * 2
      }
    }
    const pool = (words || 'QUADSLAB') + KANA
    fade(g, W, H, '#000', 0.085 + (1 - energy) * 0.04)
    g.textAlign = 'center'
    g.textBaseline = 'top'
    for (const L of layers) {
      g.font = `700 ${L.size}px "Cascadia Mono", Consolas, "MS Gothic", monospace`
      L.cols.forEach((c, i) => {
        const v = band(a.freq, Math.floor((i / L.cols.length) * 40), 40)
        c.y += L.size * c.speed * L.speed * (4 + v * 24 + a.bass * 8) * dt
        const row = Math.floor(c.y / L.size)
        if (row === c.last) return
        c.last = row
        const x = i * L.size + L.size / 2
        const y = row * L.size
        let ch: string
        let spelled = false
        if (c.spell) {
          ch = c.spell[c.pos++] ?? ''
          spelled = true
          if (c.pos >= c.spell.length) c.spell = ''
        } else ch = pool[Math.floor(Math.random() * pool.length)]
        // the cell above the head settles into the trail color
        g.fillStyle = rgba(spelled ? pal.accent : pal.accent2, L.alpha * 0.85)
        g.fillText(pool[(i * 7 + row) % pool.length], x, y - L.size)
        g.fillStyle = spelled ? '#ffffff' : rgba(v > 0.55 ? '#ffffff' : mix(pal.accent2, '#ffffff', 0.6), L.alpha)
        if (spelled) {
          g.shadowColor = pal.accent
          g.shadowBlur = L.size
        }
        g.fillText(ch, x, y)
        g.shadowBlur = 0
        if (y > H && Math.random() > 0.9) {
          c.y = Math.random() * -H * 0.3
          c.last = -999
        }
      })
    }
  },
}

// ---------------------------------------------------------------------------
// Life: Conway's Game of Life; the spectrum seeds it, beats drop patterns, cells age in color.
// ---------------------------------------------------------------------------
const PATTERNS: number[][][] = [
  [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]], // glider
  [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]], // r-pentomino
  [[0, 0], [1, 0], [2, 0], [2, 1], [1, 2]], // glider (other)
  [[1, 0], [3, 0], [0, 1], [0, 2], [3, 2], [0, 3], [1, 3], [2, 3]], // lightweight spaceship-ish
]
export const life: Engine = {
  id: 'life',
  name: 'Life',
  scale: 1,
  bloom: 0.5,
  draw({ g, W, H, a, pal, dt, energy }, st) {
    const size = Math.max(6, Math.round(Math.min(W, H) / 55))
    const cols = Math.floor(W / size)
    const rows = Math.floor(H / size)
    let cells = st.cells as Uint8Array | undefined
    if (!cells || st.cols !== cols || st.rows !== rows) {
      cells = st.cells = new Uint8Array(cols * rows)
      st.cols = cols
      st.rows = rows
      for (let i = 0; i < cells.length; i++) cells[i] = Math.random() < 0.1 ? 1 : 0
      const ramp: string[] = []
      for (let k = 0; k < 64; k++) ramp.push(k < 2 ? '#ffffff' : k < 20 ? mix(pal.accent2, pal.accent, (k - 2) / 18) : mix(pal.accent, pal.base, Math.min(1, (k - 20) / 44) * 0.7))
      st.ramp = ramp
      st.rampFor = pal.accent
    }
    if (st.rampFor !== pal.accent) st.cells = undefined
    const ramp = st.ramp as string[]
    const idx = (x: number, y: number) => ((y + rows) % rows) * cols + ((x + cols) % cols)
    for (let b = 0; b < 24; b++) {
      const v = band(a.freq, b, 24)
      if (Math.random() < v * v * 0.5) {
        const x = Math.floor(((b + Math.random()) / 24) * cols)
        const y = Math.floor(rows * (0.15 + Math.random() * 0.7))
        cells[idx(x, y)] = 1
        cells[idx(x + 1, y)] = 1
        cells[idx(x, y + 1)] = 1
      }
    }
    if (a.beat) {
      for (let k = 0; k < 4; k++) {
        const p = PATTERNS[Math.floor(Math.random() * PATTERNS.length)]
        const gx = Math.floor(Math.random() * cols)
        const gy = Math.floor(Math.random() * rows)
        for (const [ox, oy] of p) cells[idx(gx + ox, gy + oy)] = 1
      }
    }
    st.acc = ((st.acc as number) ?? 0) + dt
    if ((st.acc as number) >= 0.12 - energy * 0.08) {
      st.acc = 0
      const nx = new Uint8Array(cells.length)
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          let n = 0
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && cells[idx(x + i, y + j)]) n++
          const c = cells[y * cols + x]
          nx[y * cols + x] = (c && (n === 2 || n === 3)) || (!c && n === 3) ? Math.min(63, c + 1) : 0
        }
      }
      st.cells = cells = nx
    }
    fade(g, W, H, '#000', 0.3)
    g.strokeStyle = 'rgba(255,255,255,0.025)'
    g.lineWidth = 1
    g.beginPath()
    for (let x = 0; x <= cols; x += 4) {
      g.moveTo(x * size, 0)
      g.lineTo(x * size, H)
    }
    for (let y = 0; y <= rows; y += 4) {
      g.moveTo(0, y * size)
      g.lineTo(W, y * size)
    }
    g.stroke()
    const r = Math.max(1, size * 0.28)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const c = cells[y * cols + x]
        if (!c) continue
        g.fillStyle = ramp[c]
        const pad = c < 2 ? 0 : 1
        g.beginPath()
        g.roundRect(x * size + pad, y * size + pad, size - pad * 2, size - pad * 2, r)
        g.fill()
      }
    }
  },
}

// ---------------------------------------------------------------------------
// Harmonograph: a pen on two damped pendulums draws a figure; when it settles, the music picks
// the next one.
// ---------------------------------------------------------------------------
interface Fig { f: number[]; p: number[]; d: number; tau: number; hue: number }
export const harmono: Engine = {
  id: 'harmono',
  name: 'Harmonograph',
  scale: 1,
  bloom: 0.45,
  punch: false,
  draw({ g, W, H, a, pal, dt, kick }, st) {
    const newFig = (): Fig => {
      const ratios = [[2, 3], [3, 4], [3, 2], [1, 3], [4, 5], [2, 5], [5, 6]]
      const [p, q] = ratios[Math.floor(Math.random() * ratios.length)]
      const detune = (a.mid - 0.4) * 0.02
      return { f: [p, q + detune, p * 1.001 + a.treble * 0.01, q], p: [0, Math.random() * TAU, Math.PI / 2, Math.random() * TAU], d: 0.006 + Math.random() * 0.006, tau: 0, hue: Math.random() }
    }
    let fig = st.fig as Fig | undefined
    if (!fig) {
      fig = st.fig = newFig()
      g.fillStyle = '#000'
      g.fillRect(0, 0, W, H)
    }
    const S = Math.min(W, H) * 0.42
    const pos = (tau: number) => {
      const e = Math.exp(-fig!.d * tau)
      return [
        W / 2 + S * e * (0.6 * Math.sin(fig!.f[0] * tau + fig!.p[0]) + 0.4 * Math.sin(fig!.f[2] * tau + fig!.p[2])) * (W / Math.min(W, H)) * 0.75,
        H / 2 + S * e * (0.6 * Math.sin(fig!.f[1] * tau + fig!.p[1]) + 0.4 * Math.sin(fig!.f[3] * tau + fig!.p[3])),
        e,
      ]
    }
    // slow fade keeps the figure but lets old ones go
    fade(g, W, H, '#000', 0.012)
    const steps = 40
    const speed = 2.2 + a.bass * 4
    g.lineCap = 'round'
    let [x0, y0] = pos(fig.tau)
    const k = (fig.tau * 0.05 + fig.hue) % 1
    const e0 = Math.exp(-fig.d * fig.tau)
    g.strokeStyle = rgba(k < 0.5 ? mix(pal.accent, pal.accent2, k * 2) : mix(pal.accent2, pal.accent, (k - 0.5) * 2), 0.55 + e0 * 0.45)
    g.lineWidth = 0.8 + e0 * 1.4 + kick * 1.5
    g.lineJoin = 'round'
    g.beginPath()
    g.moveTo(x0, y0)
    for (let i = 0; i < steps; i++) {
      fig.tau += (speed * dt) / steps
      const [x, y] = pos(fig.tau)
      g.lineTo(x, y)
      x0 = x
      y0 = y
    }
    g.stroke()
    if (Math.exp(-fig.d * fig.tau) < 0.08) {
      st.fig = newFig()
      fade(g, W, H, '#000', 0.6)
    }
  },
}

// ---------------------------------------------------------------------------
// Ridges: a synthwave night: stars, a striped sun, mountains, a scrolling neon grid and a valley
// of spectrum ridges.
// ---------------------------------------------------------------------------
export const ridges: Engine = {
  id: 'ridges',
  name: 'Ridges',
  scale: 1,
  bloom: 0.55,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    const COLS = 56
    const ROWS = 26
    const hist = (st.hist as Float32Array[]) ?? (st.hist = [])
    st.acc = ((st.acc as number) ?? 0) + dt
    if ((st.acc as number) > 0.06) {
      st.acc = 0
      const row = new Float32Array(COLS)
      for (let i = 0; i < COLS; i++) {
        // lows at the edges, highs toward the middle: a valley with a road down the centre
        const j = Math.abs(i - (COLS - 1) / 2) / ((COLS - 1) / 2)
        const road = Math.max(0, (j - 0.18) / 0.82)
        row[i] = band(a.freq, Math.floor((1 - j) * 34), 36) * road
      }
      hist.unshift(row)
      if (hist.length > ROWS) hist.pop()
    }
    const horizon = H * 0.42
    // sky
    const sky = g.createLinearGradient(0, 0, 0, horizon)
    sky.addColorStop(0, '#02010a')
    sky.addColorStop(0.7, mix(pal.base, pal.accent, 0.15))
    sky.addColorStop(1, mix(pal.accent, '#000', 0.55))
    g.fillStyle = sky
    g.fillRect(0, 0, W, horizon)
    g.fillStyle = '#000'
    g.fillRect(0, horizon, W, H - horizon)
    const stars = (st.stars as number[][]) ?? (st.stars = Array.from({ length: 120 }, () => [Math.random(), Math.random() * 0.8, Math.random()]))
    for (const [x, y, b] of stars) {
      g.fillStyle = `rgba(255,255,255,${0.2 + b * 0.6 * (0.5 + 0.5 * Math.sin(t * 3 + x * 40))})`
      g.fillRect(x * W, y * horizon, 1.5, 1.5)
    }
    // sun with cut stripes
    const sunR = Math.min(W, H) * (0.19 + a.bass * 0.02 + kick * 0.01)
    const sy = horizon - sunR * 0.15
    g.save()
    g.beginPath()
    g.rect(0, 0, W, sy - sunR * 0.35)
    for (let k = 0; k < 7; k++) {
      const y0 = sy - sunR * 0.35 + k * (sunR * 0.13)
      g.rect(0, y0 + k * 1.2 + 2, W, sunR * 0.13 - (k * 1.2 + 2))
    }
    g.clip()
    const sun = g.createLinearGradient(0, sy - sunR, 0, sy)
    sun.addColorStop(0, '#ffe08a')
    sun.addColorStop(0.45, pal.accent)
    sun.addColorStop(1, pal.accent2)
    g.fillStyle = sun
    g.shadowColor = pal.accent
    g.shadowBlur = 50
    g.beginPath()
    g.arc(W / 2, sy, sunR, Math.PI, TAU)
    g.fill()
    g.restore()
    // mountains
    const r = rng(5)
    for (let layer = 0; layer < 2; layer++) {
      g.fillStyle = layer ? '#07040f' : mix(pal.base, '#000', 0.3)
      g.beginPath()
      g.moveTo(0, horizon)
      const peaks = 9
      for (let k = 0; k <= peaks; k++) {
        const x = (k / peaks) * W
        const h = (0.04 + r() * (layer ? 0.08 : 0.12)) * H
        g.lineTo(x, horizon - h)
      }
      g.lineTo(W, horizon)
      g.closePath()
      g.fill()
      g.strokeStyle = rgba(pal.accent, layer ? 0.5 : 0.25)
      g.lineWidth = 1
      g.stroke()
    }
    // scrolling grid
    st.scroll = (((st.scroll as number) ?? 0) + dt * (0.6 + a.bass * 2.4)) % 1
    const sc = st.scroll as number
    g.strokeStyle = rgba(pal.accent2, 0.55)
    g.lineWidth = 1.2
    g.beginPath()
    for (let k = 0; k < 18; k++) {
      const z = (k + 1 - sc) / 18
      const y = horizon + (H - horizon) * Math.pow(z, 2.2)
      g.moveTo(0, y)
      g.lineTo(W, y)
    }
    for (let k = -14; k <= 14; k++) {
      g.moveTo(W / 2 + k * (W / 28), horizon)
      g.lineTo(W / 2 + k * (W / 28) * 6, H)
    }
    g.stroke()
    // ridges, far to near
    for (let i = hist.length - 1; i >= 0; i--) {
      const z = (i + sc) / ROWS
      const y0 = horizon + (H - horizon) * Math.pow(1 - z, 2.2)
      const spread = W * (0.32 + (1 - z) * 1.1)
      const amp = (H - horizon) * 0.7 * (1 - z * 0.6)
      g.beginPath()
      for (let k = 0; k < COLS; k++) {
        const x = W / 2 + (k / (COLS - 1) - 0.5) * spread * 2
        const y = y0 - hist[i][k] * amp
        if (k === 0) g.moveTo(x, y)
        else g.lineTo(x, y)
      }
      g.strokeStyle = rgba(i % 2 ? pal.accent2 : pal.accent, 0.2 + (1 - z) * 0.8)
      g.lineWidth = 1 + (1 - z) * 2
      g.stroke()
    }
    // horizon glow
    const hg = g.createLinearGradient(0, horizon - 20, 0, horizon + 30)
    hg.addColorStop(0, 'rgba(0,0,0,0)')
    hg.addColorStop(0.5, rgba(pal.accent, 0.35 + kick * 0.3))
    hg.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = hg
    g.fillRect(0, horizon - 20, W, 50)
  },
}

// ---------------------------------------------------------------------------
// Oscilloscope: a CRT with a graticule, the waveform with phosphor persistence, a spectrum trace,
// an XY figure, and readouts (peak frequency, tempo).
// ---------------------------------------------------------------------------
export const scope: Engine = {
  id: 'scope',
  name: 'Oscilloscope',
  scale: 1,
  bloom: 0.6,
  draw({ g, W, H, a, pal, t, dt }, st) {
    const phos = pal.accent2
    fade(g, W, H, '#020403', 0.28)
    const pad = Math.min(W, H) * 0.05
    const x0 = pad
    const y0 = pad
    const w = W - pad * 2
    const h = H - pad * 2
    // graticule
    g.strokeStyle = 'rgba(255,255,255,0.07)'
    g.lineWidth = 1
    g.beginPath()
    for (let k = 0; k <= 10; k++) {
      g.moveTo(x0 + (k / 10) * w, y0)
      g.lineTo(x0 + (k / 10) * w, y0 + h)
    }
    for (let k = 0; k <= 8; k++) {
      g.moveTo(x0, y0 + (k / 8) * h)
      g.lineTo(x0 + w, y0 + (k / 8) * h)
    }
    g.stroke()
    g.strokeStyle = 'rgba(255,255,255,0.14)'
    g.beginPath()
    for (let k = 0; k <= 50; k++) {
      const x = x0 + (k / 50) * w
      g.moveTo(x, y0 + h / 2 - 4)
      g.lineTo(x, y0 + h / 2 + 4)
    }
    g.stroke()
    // waveform, triggered on a rising zero crossing
    const wave = a.wave
    let start = 0
    for (let i = 1; i < wave.length / 2; i++) {
      if (wave[i - 1] < 128 && wave[i] >= 128) {
        start = i
        break
      }
    }
    const len = Math.min(wave.length - start, 1024)
    const trace = (color: string, width: number, blur: number) => {
      g.strokeStyle = color
      g.lineWidth = width
      g.shadowColor = color
      g.shadowBlur = blur
      g.beginPath()
      for (let i = 0; i < len; i++) {
        const x = x0 + (i / (len - 1)) * w
        const y = y0 + h * 0.4 + ((wave[start + i] - 128) / 128) * h * 0.34
        if (i === 0) g.moveTo(x, y)
        else g.lineTo(x, y)
      }
      g.stroke()
      g.shadowBlur = 0
    }
    trace(phos, Math.max(2, h / 130), 18)
    trace('rgba(255,255,255,0.85)', 1, 0)
    // spectrum trace along the bottom
    const n = 96
    const v = bands(st, 'v', a.freq, n, dt, 3)
    g.strokeStyle = rgba(pal.accent, 0.85)
    g.lineWidth = 1.5
    g.beginPath()
    for (let i = 0; i < n; i++) {
      const x = x0 + (i / (n - 1)) * w
      const y = y0 + h - v[i] * h * 0.22
      if (i === 0) g.moveTo(x, y)
      else g.lineTo(x, y)
    }
    g.stroke()
    // XY figure (the signal against itself a quarter period later)
    const box = Math.min(w, h) * 0.24
    const bx = x0 + w - box - 10
    const by = y0 + 10
    g.strokeStyle = 'rgba(255,255,255,0.12)'
    g.strokeRect(bx, by, box, box)
    g.strokeStyle = rgba(phos, 0.8)
    g.beginPath()
    const lag = 37
    for (let i = 0; i < 400; i++) {
      const x = bx + box / 2 + ((wave[i] - 128) / 128) * box * 0.48
      const y = by + box / 2 + ((wave[i + lag] - 128) / 128) * box * 0.48
      if (i === 0) g.moveTo(x, y)
      else g.lineTo(x, y)
    }
    g.stroke()
    // readouts
    let peak = 0
    for (let i = 3; i < a.freq.length; i++) if (a.freq[i] > a.freq[peak]) peak = i
    const hz = Math.round((peak * 22050) / a.freq.length)
    const beats = (st.beats as number[]) ?? (st.beats = [])
    if (a.beat) {
      beats.push(t)
      while (beats.length > 9) beats.shift()
    }
    let bpm = 0
    if (beats.length > 3) {
      const iv = (beats[beats.length - 1] - beats[0]) / (beats.length - 1)
      bpm = Math.round(60 / iv)
      while (bpm > 0 && bpm < 70) bpm *= 2
      while (bpm > 190) bpm /= 2
    }
    g.font = `600 ${Math.max(10, Math.round(h / 30))}px "Cascadia Mono", Consolas, monospace`
    g.fillStyle = rgba(phos, 0.9)
    g.textBaseline = 'top'
    g.fillText(`CH1  ${a.live ? 'RUN' : 'STOP'}`, x0 + 8, y0 + 8)
    g.fillText(`PEAK ${a.live ? hz : '---'} Hz`, x0 + 8, y0 + 8 + h / 24)
    g.fillText(`TEMPO ${bpm ? Math.round(bpm) : '---'} BPM`, x0 + 8, y0 + 8 + (h / 24) * 2)
    g.fillText(`LVL ${'█'.repeat(Math.round(clamp(a.bass) * 10)).padEnd(10, '·')}`, x0 + 8, y0 + 8 + (h / 24) * 3)
    // scanlines
    g.fillStyle = 'rgba(0,0,0,0.16)'
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1)
  },
}
