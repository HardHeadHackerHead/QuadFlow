/** Spectrum, Bloom, Lyrics, Mosaic, Kaleidoscope, Liquid. */
import { TAU, band, bands, buffer, clamp, fade, mix, rgba, type DrawInput, type Engine, type St } from './util'

// ---------------------------------------------------------------------------
// Spectrum: a segmented LED analyser, colored across the spectrum, with peak caps and a floor.
// ---------------------------------------------------------------------------
export const spectrum: Engine = {
  id: 'spectrum',
  name: 'Spectrum',
  scale: 1,
  bloom: 0.45,
  draw({ g, W, H, a, pal, dt, kick, energy }, st) {
    const n = Math.max(32, Math.min(80, Math.floor(W / 16)))
    const v = bands(st, 'v', a.freq, n, dt, 1.6)
    let peaks = st.peaks as Float32Array | undefined
    let hold = st.hold as Float32Array | undefined
    if (!peaks || peaks.length !== n) {
      peaks = st.peaks = new Float32Array(n)
      hold = st.hold = new Float32Array(n)
    }
    // backdrop
    const bg = g.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, '#000')
    bg.addColorStop(0.72, mix(pal.base, '#000', 0.2))
    bg.addColorStop(1, '#000')
    g.fillStyle = bg
    g.fillRect(0, 0, W, H)
    const glow = g.createRadialGradient(W / 2, H * 0.72, 0, W / 2, H * 0.72, W * 0.6)
    glow.addColorStop(0, rgba(pal.accent, 0.12 + energy * 0.25 + kick * 0.15))
    glow.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = glow
    g.fillRect(0, 0, W, H)
    const floor = H * 0.72
    const maxH = floor * 0.9
    const gap = Math.max(2, W / n / 5)
    const bw = W / n - gap
    const seg = Math.max(3, Math.round(maxH / 40))
    const segGap = Math.max(1, Math.round(seg * 0.3))
    for (let i = 0; i < n; i++) {
      if (v[i] >= peaks[i]) {
        peaks[i] = v[i]
        hold![i] = 0.35
      } else if ((hold![i] -= dt) <= 0) peaks[i] = Math.max(v[i], peaks[i] - dt * 0.6)
      const x = i * (bw + gap) + gap / 2
      const h = v[i] * maxH
      const color = mix(pal.accent2, pal.accent, i / (n - 1))
      const lit = Math.floor(h / seg)
      for (let k = 0; k < lit; k++) {
        const y = floor - (k + 1) * seg
        const hot = k / (maxH / seg)
        g.fillStyle = hot > 0.82 ? '#fff' : color
        g.globalAlpha = 0.55 + hot * 0.45
        g.fillRect(x, y + segGap, bw, seg - segGap)
        // reflection
        g.globalAlpha = 0.16 * (1 - k / 14)
        if (k < 14) g.fillRect(x, floor + 3 + k * seg * 0.7, bw, (seg - segGap) * 0.7)
      }
      // peak cap
      const py = floor - peaks[i] * maxH - seg
      g.globalAlpha = 1
      g.fillStyle = '#fff'
      g.shadowColor = color
      g.shadowBlur = 12
      g.fillRect(x, py + segGap, bw, Math.max(2, seg * 0.5))
      g.shadowBlur = 0
    }
    g.globalAlpha = 1
    // floor line
    g.fillStyle = rgba(pal.accent, 0.35 + kick * 0.6)
    g.fillRect(0, floor + 1, W, Math.max(1, H / 300))
  },
}

// ---------------------------------------------------------------------------
// Bloom: the cover as a spinning record inside a smooth spectrum ring; beats send shockwaves.
// ---------------------------------------------------------------------------
interface Ring { r: number; life: number }
interface Mote { x: number; y: number; vx: number; vy: number; life: number; c: string }
export const bloom: Engine = {
  id: 'bloom',
  name: 'Bloom',
  scale: 1,
  bloom: 0.5,
  draw({ g, W, H, a, pal, t, dt, cover, kick, energy }, st) {
    const n = 96
    const v = bands(st, 'v', a.freq, n / 2, dt, 2.5)
    const cx = W / 2
    const cy = H / 2
    const S = Math.min(W, H)
    const r0 = S * (0.2 + kick * 0.012)
    // backdrop: the cover, huge and blurred (cached), plus trails
    if (cover && cover.complete && cover.naturalWidth && st.bgFor !== cover.src) {
      const b = buffer(st, 'bg', 160, 160)
      const bgc = b.getContext('2d')!
      bgc.filter = 'blur(10px) saturate(1.6) brightness(0.55)'
      bgc.drawImage(cover, -20, -20, 200, 200)
      bgc.filter = 'none'
      st.bgFor = cover.src
    }
    fade(g, W, H, '#000', 0.45)
    if (st.bg) {
      g.globalAlpha = 0.18 + energy * 0.2
      const s = Math.max(W, H) * 1.2
      g.drawImage(st.bg as HTMLCanvasElement, cx - s / 2, cy - s / 2, s, s)
      g.globalAlpha = 1
    }
    // shockwaves
    const rings = (st.rings as Ring[]) ?? (st.rings = [])
    const motes = (st.motes as Mote[]) ?? (st.motes = [])
    if (a.beat) {
      rings.push({ r: r0, life: 1 })
      for (let i = 0; i < 40; i++) {
        const k = Math.floor(Math.random() * n)
        const ang = (k / n) * TAU - Math.PI / 2
        const sp = S * (0.25 + Math.random() * 0.5)
        motes.push({ x: cx + Math.cos(ang) * r0 * 1.3, y: cy + Math.sin(ang) * r0 * 1.3, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, c: Math.random() < 0.5 ? pal.accent : pal.accent2 })
      }
    }
    g.lineWidth = Math.max(1.5, S / 300)
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]
      r.r += S * 0.55 * dt
      r.life -= dt * 0.9
      if (r.life <= 0) {
        rings.splice(i, 1)
        continue
      }
      g.strokeStyle = rgba(pal.accent2, r.life * 0.6)
      g.beginPath()
      g.arc(cx, cy, r.r, 0, TAU)
      g.stroke()
    }
    g.globalCompositeOperation = 'lighter'
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i]
      m.x += m.vx * dt
      m.y += m.vy * dt
      m.vx *= 1 - dt * 1.5
      m.vy *= 1 - dt * 1.5
      m.life -= dt * 0.8
      if (m.life <= 0) {
        motes.splice(i, 1)
        continue
      }
      g.fillStyle = rgba(m.c, m.life)
      g.fillRect(m.x - 1.5, m.y - 1.5, 3, 3)
    }
    g.globalCompositeOperation = 'source-over'
    // smooth spectrum ring (mirrored), filled and outlined
    const len = S * 0.26
    const pts: [number, number][] = []
    for (let i = 0; i < n; i++) {
      const j = i < n / 2 ? i : n - 1 - i
      const ang = (i / n) * TAU - Math.PI / 2
      const r = r0 + 6 + v[j] * len
      pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r])
    }
    const path = () => {
      g.beginPath()
      for (let i = 0; i <= n; i++) {
        const p0 = pts[i % n]
        const p1 = pts[(i + 1) % n]
        const mx = (p0[0] + p1[0]) / 2
        const my = (p0[1] + p1[1]) / 2
        if (i === 0) g.moveTo(mx, my)
        else g.quadraticCurveTo(p0[0], p0[1], mx, my)
      }
      g.closePath()
    }
    const fill = g.createRadialGradient(cx, cy, r0, cx, cy, r0 + len)
    fill.addColorStop(0, rgba(pal.accent, 0.55))
    fill.addColorStop(1, rgba(pal.accent2, 0.15))
    g.fillStyle = fill
    path()
    g.fill()
    g.strokeStyle = '#fff'
    g.lineWidth = Math.max(1.5, S / 260)
    g.shadowColor = pal.accent
    g.shadowBlur = 16
    path()
    g.stroke()
    g.shadowBlur = 0
    // spokes
    for (let i = 0; i < n; i++) {
      const j = i < n / 2 ? i : n - 1 - i
      const ang = (i / n) * TAU - Math.PI / 2
      const r1 = r0 + 10 + v[j] * len * 1.25
      g.strokeStyle = rgba(i % 2 ? pal.accent : pal.accent2, 0.25 + v[j] * 0.6)
      g.lineWidth = 2
      g.beginPath()
      g.moveTo(cx + Math.cos(ang) * (r1 - 6), cy + Math.sin(ang) * (r1 - 6))
      g.lineTo(cx + Math.cos(ang) * (r1 + v[j] * 14), cy + Math.sin(ang) * (r1 + v[j] * 14))
      g.stroke()
    }
    // the record
    g.save()
    g.beginPath()
    g.arc(cx, cy, r0, 0, TAU)
    g.clip()
    g.translate(cx, cy)
    g.rotate(t * 0.55)
    if (cover && cover.complete && cover.naturalWidth) g.drawImage(cover, -r0, -r0, r0 * 2, r0 * 2)
    else {
      const f = g.createLinearGradient(-r0, -r0, r0, r0)
      f.addColorStop(0, pal.accent)
      f.addColorStop(1, pal.accent2)
      g.fillStyle = f
      g.fillRect(-r0, -r0, r0 * 2, r0 * 2)
    }
    // grooves and a sheen
    g.strokeStyle = 'rgba(0,0,0,0.25)'
    g.lineWidth = 1
    for (let r = r0 * 0.35; r < r0; r += r0 / 18) {
      g.beginPath()
      g.arc(0, 0, r, 0, TAU)
      g.stroke()
    }
    const sheen = g.createLinearGradient(-r0, -r0, r0, r0)
    sheen.addColorStop(0.35, 'rgba(255,255,255,0)')
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.18)')
    sheen.addColorStop(0.65, 'rgba(255,255,255,0)')
    g.rotate(-t * 0.55)
    g.fillStyle = sheen
    g.fillRect(-r0, -r0, r0 * 2, r0 * 2)
    g.restore()
    g.strokeStyle = 'rgba(255,255,255,0.7)'
    g.lineWidth = 2
    g.beginPath()
    g.arc(cx, cy, r0, 0, TAU)
    g.stroke()
    g.fillStyle = '#0a0a0a'
    g.beginPath()
    g.arc(cx, cy, r0 * 0.07, 0, TAU)
    g.fill()
  },
}

// ---------------------------------------------------------------------------
// Lyrics: kinetic type. The line's words pop in as they are sung, the sung word glows, beats
// shake the block; a finished line flies away.
// ---------------------------------------------------------------------------
interface Word { w: string; x: number; y: number; width: number }
interface Layout { text: string; size: number; words: Word[] }
const FONT = (px: number) => `900 ${px}px Inter, "Segoe UI", system-ui, sans-serif`

function layoutLine(g: CanvasRenderingContext2D, text: string, W: number, H: number): Layout {
  const words = text.split(/\s+/).filter(Boolean)
  let size = H * 0.26
  let rows: string[][] = []
  for (; size > 10; size *= 0.92) {
    g.font = FONT(size)
    const space = g.measureText(' ').width
    rows = [[]]
    let used = 0
    for (const w of words) {
      const ww = g.measureText(w).width
      if (used > 0 && used + space + ww > W * 0.86) {
        rows.push([])
        used = 0
      }
      rows[rows.length - 1].push(w)
      used += (used > 0 ? space : 0) + ww
    }
    if (rows.length <= 4 && rows.length * size * 1.08 < H * 0.7 && words.every((w) => g.measureText(w).width < W * 0.9)) break
  }
  g.font = FONT(size)
  const space = g.measureText(' ').width
  const lh = size * 1.08
  const out: Word[] = []
  rows.forEach((row, r) => {
    const widths = row.map((w) => g.measureText(w).width)
    const total = widths.reduce((s, x) => s + x, 0) + space * (row.length - 1)
    let x = (W - total) / 2
    const y = H / 2 - ((rows.length - 1) * lh) / 2 + r * lh
    row.forEach((w, i) => {
      out.push({ w, x, y, width: widths[i] })
      x += widths[i] + space
    })
  })
  return { text, size, words: out }
}

export const lyrics: Engine = {
  id: 'lyrics',
  name: 'Lyrics',
  scale: 1,
  bloom: 0.3,
  draw({ g, W, H, a, pal, t, dt, kick, lyric, lyricNext, lyricProgress, energy }, st) {
    const text = lyric.replace(/^\((.*)\)$/, '$1').toUpperCase()
    let lay = st.lay as Layout | undefined
    if (!lay || lay.text !== text || st.lw !== W || st.lh !== H) {
      if (lay && lay.text !== text) {
        st.old = lay
        st.oldAge = 0
      }
      lay = st.lay = layoutLine(g, text, W, H)
      st.lw = W
      st.lh = H
      st.born = t
    }
    // background: sweeping light bars
    g.fillStyle = '#000'
    g.fillRect(0, 0, W, H)
    g.save()
    g.translate(W / 2, H / 2)
    g.rotate(-0.35)
    for (let k = -6; k <= 6; k++) {
      const x = ((k * W) / 6 + ((t * W) / 10) % (W / 6))
      const gr = g.createLinearGradient(x - W / 14, 0, x + W / 14, 0)
      gr.addColorStop(0, 'rgba(0,0,0,0)')
      gr.addColorStop(0.5, rgba(k % 2 ? pal.accent : pal.accent2, 0.05 + energy * 0.08))
      gr.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = gr
      g.fillRect(x - W / 14, -H * 1.5, W / 7, H * 3)
    }
    g.restore()
    // the old line flies up and away
    const old = st.old as Layout | undefined
    if (old) {
      st.oldAge = (st.oldAge as number) + dt
      const p = (st.oldAge as number) / 0.6
      if (p >= 1) st.old = undefined
      else {
        g.font = FONT(old.size)
        g.textBaseline = 'middle'
        g.fillStyle = `rgba(255,255,255,${(1 - p) * 0.7})`
        for (const w of old.words) g.fillText(w.w, w.x, w.y - p * H * 0.35 - p * p * H * 0.2)
      }
    }
    // the current line
    const words = lay.words
    const shown = Math.min(words.length, Math.floor(lyricProgress * words.length * 1.1) + 1)
    const age = t - (st.born as number)
    const shake = (kick * 0.04 + a.bass * 0.012) * lay.size
    g.font = FONT(lay.size)
    g.textBaseline = 'middle'
    words.forEach((w, i) => {
      const revealAt = (i / Math.max(1, words.length)) / 1.1
      const since = i < shown ? Math.max(0, age - revealAt * 0.15) : -1
      const pop = since < 0 ? 0 : clamp(since * 6)
      const cx = w.x + w.width / 2
      const jx = Math.sin(t * 31 + i * 7) * shake
      const jy = Math.cos(t * 27 + i * 3) * shake
      g.save()
      g.translate(cx + jx, w.y + jy)
      const sc = since < 0 ? 1 : 1 + (1 - pop) * 0.45
      g.scale(sc, sc)
      if (since < 0) {
        g.strokeStyle = 'rgba(255,255,255,0.18)'
        g.lineWidth = Math.max(1, lay.size / 40)
        g.strokeText(w.w, -w.width / 2, 0)
      } else {
        const current = i === shown - 1 && lyricProgress < 0.999
        if (kick > 0.2) {
          g.globalCompositeOperation = 'lighter'
          g.fillStyle = rgba(pal.accent, 0.6 * kick)
          g.fillText(w.w, -w.width / 2 - kick * 10, 0)
          g.fillStyle = rgba(pal.accent2, 0.6 * kick)
          g.fillText(w.w, -w.width / 2 + kick * 10, 0)
          g.globalCompositeOperation = 'source-over'
        }
        g.globalAlpha = pop
        g.fillStyle = current ? mix(pal.accent, '#ffffff', 0.25) : '#fff'
        if (current) {
          g.shadowColor = pal.accent
          g.shadowBlur = lay.size * 0.5
        }
        g.fillText(w.w, -w.width / 2, 0)
        g.shadowBlur = 0
        g.globalAlpha = 1
      }
      g.restore()
    })
    // next line, small, at the bottom
    if (lyricNext) {
      g.font = `700 ${Math.max(11, lay.size * 0.28)}px Inter, "Segoe UI", system-ui, sans-serif`
      g.textAlign = 'center'
      g.fillStyle = 'rgba(255,255,255,0.35)'
      g.fillText(lyricNext.toUpperCase(), W / 2, H * 0.9)
      g.textAlign = 'start'
    }
  },
}

// ---------------------------------------------------------------------------
// Mosaic: the cover rebuilt as an isometric city of blocks that rise with the spectrum.
// ---------------------------------------------------------------------------
export const mosaic: Engine = {
  id: 'mosaic',
  name: 'Mosaic',
  scale: 1,
  bloom: 0.3,
  draw({ g, W, H, a, pal, t, kick, cover }, st) {
    const N = 22
    const key = cover?.src ?? pal.accent
    if (st.key !== key || !st.cells) {
      st.key = key
      const c = document.createElement('canvas')
      c.width = c.height = N
      const cg = c.getContext('2d', { willReadFrequently: true })!
      if (cover && cover.complete && cover.naturalWidth) cg.drawImage(cover, 0, 0, N, N)
      else {
        const gr = cg.createLinearGradient(0, 0, N, N)
        gr.addColorStop(0, pal.accent)
        gr.addColorStop(1, pal.accent2)
        cg.fillStyle = gr
        cg.fillRect(0, 0, N, N)
      }
      st.cells = cg.getImageData(0, 0, N, N).data
      st.h = new Float32Array(N * N)
    }
    const px = st.cells as Uint8ClampedArray
    const hts = st.h as Float32Array
    const sky = g.createLinearGradient(0, 0, 0, H)
    sky.addColorStop(0, mix(pal.base, '#000', 0.3))
    sky.addColorStop(1, '#000')
    g.fillStyle = sky
    g.fillRect(0, 0, W, H)
    // ripples from beats
    const ripples = (st.rip as number[]) ?? (st.rip = [])
    if (a.beat) ripples.push(t)
    while (ripples.length && t - ripples[0] > 2) ripples.shift()
    const tw = Math.min(W / (N * 1.05), (H / (N * 0.62)) * 0.9)
    const th = tw / 2
    const maxH = H * 0.28
    const ox = W / 2
    const oy = H / 2 - (N * th) / 2 + maxH * 0.35 + Math.sin(t * 0.5) * H * 0.01
    const shade = (r: number, gg: number, b: number, k: number) => `rgb(${Math.min(255, r * k) | 0},${Math.min(255, gg * k) | 0},${Math.min(255, b * k) | 0})`
    for (let s = 0; s < N * 2 - 1; s++) {
      for (let i = 0; i <= s; i++) {
        const j = s - i
        if (i >= N || j >= N) continue
        const dx = i - N / 2 + 0.5
        const dy = j - N / 2 + 0.5
        const dist = Math.sqrt(dx * dx + dy * dy) / (N * 0.71)
        let target = band(a.freq, Math.floor(dist * 36), 36) * 0.85 + 0.04
        for (const r0 of ripples) {
          const front = (t - r0) * 0.9
          target += Math.max(0, 0.4 - Math.abs(dist - front) * 3) * (1 - (t - r0) / 2)
        }
        const k = j * N + i
        hts[k] += (target - hts[k]) * 0.3
        const h = hts[k] * maxH
        const x = ox + (i - j) * (tw / 2)
        const y = oy + (i + j) * (th / 2)
        const p = (j * N + i) * 4
        const r = px[p]
        const gg = px[p + 1]
        const b = px[p + 2]
        const lift = 1 + hts[k] * 0.6 + kick * 0.15
        // left face
        g.fillStyle = shade(r, gg, b, 0.45)
        g.beginPath()
        g.moveTo(x - tw / 2, y)
        g.lineTo(x, y + th / 2)
        g.lineTo(x, y + th / 2 - h)
        g.lineTo(x - tw / 2, y - h)
        g.fill()
        // right face
        g.fillStyle = shade(r, gg, b, 0.7)
        g.beginPath()
        g.moveTo(x + tw / 2, y)
        g.lineTo(x, y + th / 2)
        g.lineTo(x, y + th / 2 - h)
        g.lineTo(x + tw / 2, y - h)
        g.fill()
        // top
        g.fillStyle = shade(r, gg, b, lift)
        g.beginPath()
        g.moveTo(x, y - th / 2 - h)
        g.lineTo(x + tw / 2, y - h)
        g.lineTo(x, y + th / 2 - h)
        g.lineTo(x - tw / 2, y - h)
        g.closePath()
        g.fill()
        if (hts[k] > 0.6) {
          g.strokeStyle = rgba('#ffffff', (hts[k] - 0.6) * 1.5)
          g.lineWidth = 1
          g.stroke()
        }
      }
    }
  },
}

// ---------------------------------------------------------------------------
// Kaleidoscope: shapes painted into one wedge, swirled by feedback, mirrored all around.
// ---------------------------------------------------------------------------
export const kaleido: Engine = {
  id: 'kaleido',
  name: 'Kaleidoscope',
  scale: 0.75,
  bloom: 0.3,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    const R = Math.ceil(Math.hypot(W, H) / 2)
    const b = buffer(st, 'wedge', R, R)
    const tmp = buffer(st, 'tmp', R, R)
    const bg = b.getContext('2d')!
    // feedback: the wedge drifts outward and turns a little each frame
    const tg = tmp.getContext('2d')!
    tg.globalCompositeOperation = 'copy'
    tg.drawImage(b, 0, 0)
    bg.globalCompositeOperation = 'source-over'
    bg.fillStyle = 'rgba(0,0,0,0.3)'
    bg.fillRect(0, 0, R, R)
    bg.save()
    bg.translate(R * 0.015, 0)
    bg.rotate(0.006 + a.mid * 0.01)
    bg.globalAlpha = 0.72
    bg.drawImage(tmp, 0, 0, R * 1.01, R * 1.01)
    bg.restore()
    bg.globalAlpha = 1
    const v = bands(st, 'v', a.freq, 16, dt)
    for (let i = 0; i < 16; i++) {
      const r = R * (0.08 + (i / 16) * 0.85)
      const ang = 0.28 * (0.5 + 0.5 * Math.sin(t * (0.4 + i * 0.05) + i))
      const x = Math.cos(ang) * r
      const y = Math.sin(ang) * r
      const c = i % 3 === 0 ? pal.accent : i % 3 === 1 ? pal.accent2 : '#ffffff'
      bg.fillStyle = rgba(c, 0.15 + v[i] * 0.45)
      const s = 2 + v[i] * R * 0.045
      bg.beginPath()
      if (i % 2) bg.arc(x, y, s, 0, TAU)
      else {
        bg.moveTo(x, y - s)
        bg.lineTo(x + s, y + s)
        bg.lineTo(x - s, y + s)
        bg.closePath()
      }
      bg.fill()
      bg.strokeStyle = rgba(c, 0.85)
      bg.lineWidth = 1.5
      bg.beginPath()
      bg.arc(x, y, s * 1.8, 0, TAU)
      bg.stroke()
    }
    bg.strokeStyle = rgba(pal.accent2, 0.9)
    bg.lineWidth = 2
    bg.beginPath()
    for (let i = 0; i < 160; i++) {
      const x = (i / 159) * R
      const y = R * 0.12 + ((a.wave[i * 5] - 128) / 128) * R * 0.12
      if (i === 0) bg.moveTo(x, y)
      else bg.lineTo(x, y)
    }
    bg.stroke()
    const N = 8
    const seg = Math.PI / N
    g.fillStyle = '#000'
    g.fillRect(0, 0, W, H)
    g.save()
    g.translate(W / 2, H / 2)
    g.rotate(t * 0.07 + kick * 0.05)
    const z = 1 + a.bass * 0.06
    g.scale(z, z)
    for (let i = 0; i < N * 2; i++) {
      g.save()
      g.rotate(i * seg)
      if (i % 2) {
        g.rotate(seg)
        g.scale(1, -1)
      }
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(R, 0)
      g.lineTo(R * Math.cos(seg), R * Math.sin(seg))
      g.closePath()
      g.clip()
      g.drawImage(b, 0, 0)
      g.restore()
    }
    g.restore()
    const core = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.min(W, H) * 0.2)
    core.addColorStop(0, rgba('#ffffff', 0.5 * kick + 0.15 * a.bass))
    core.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = core
    g.fillRect(0, 0, W, H)
  },
}

// ---------------------------------------------------------------------------
// Liquid: MilkDrop-style feedback; rainbow waveform rings melt outward and turn.
// ---------------------------------------------------------------------------
function ring(d: DrawInput, R: number, phase: number, width: number, inv: boolean) {
  const { g, W, H, a, t } = d
  const N = 220
  g.lineWidth = width
  g.beginPath()
  for (let i = 0; i <= N; i++) {
    const k = Math.floor(((i % N) / N) * Math.min(a.wave.length, 1024))
    const w = (a.wave[k] - 128) / 128
    const r = R * (1 + (inv ? -w : w) * 0.55)
    const ang = (i / N) * TAU + phase + t * 0.2
    const x = W / 2 + Math.cos(ang) * r
    const y = H / 2 + Math.sin(ang) * r
    if (i === 0) g.moveTo(x, y)
    else g.lineTo(x, y)
  }
  g.stroke()
}

export const milk: Engine = {
  id: 'milk',
  name: 'Liquid',
  scale: 0.5,
  bloom: 0.25,
  draw(d, st: St) {
    const { g, W, H, a, pal, t, dt, kick } = d
    const buf = buffer(st, 'buf', W, H)
    const bg = buf.getContext('2d')!
    bg.globalCompositeOperation = 'copy'
    bg.drawImage(g.canvas, 0, 0)
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = 'rgba(0,0,0,0.22)'
    g.fillRect(0, 0, W, H)
    const zoom = 1.015 + a.bass * 0.05 + kick * 0.04
    const rot = Math.sin(t * 0.21) * 0.015 + a.mid * 0.012
    g.save()
    g.translate(W / 2 + Math.sin(t * 0.37) * W * 0.004, H / 2 + Math.cos(t * 0.29) * H * 0.004)
    g.rotate(rot)
    g.scale(zoom, zoom)
    g.globalAlpha = 0.84
    g.filter = `hue-rotate(${(dt * 35).toFixed(1)}deg)`
    g.drawImage(buf, -W / 2, -H / 2)
    g.filter = 'none'
    g.restore()
    g.globalAlpha = 1
    const S = Math.min(W, H)
    const cg = g.createConicGradient(t * 0.5, W / 2, H / 2)
    cg.addColorStop(0, pal.accent)
    cg.addColorStop(0.5, pal.accent2)
    cg.addColorStop(1, pal.accent)
    g.strokeStyle = cg
    ring(d, S * (0.18 + a.bass * 0.1), 0, Math.max(1.5, S / 120), false)
    g.strokeStyle = rgba('#ffffff', 0.4)
    ring(d, S * (0.1 + a.mid * 0.06), Math.PI, Math.max(1, S / 220), true)
    if (kick > 0.9) {
      g.strokeStyle = rgba(pal.accent2, 0.8)
      g.lineWidth = S / 80
      g.beginPath()
      g.arc(W / 2, H / 2, S * 0.36, 0, TAU)
      g.stroke()
    }
  },
}
