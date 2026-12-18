/** Warp, Plasma, Fireworks, Galaxy, Hex Tunnel, Lava. */
import { TAU, band, bands, fade, lut, mix, rgba, rng, toRgb, type Engine } from './util'

// ---------------------------------------------------------------------------
// Warp: hyperspace. Streaking stars over a drifting nebula; beats kick in a jump.
// ---------------------------------------------------------------------------
interface WStar { x: number; y: number; z: number; pz: number; c: number }
export const warp: Engine = {
  id: 'warp',
  name: 'Warp',
  scale: 1,
  bloom: 0.5,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    const count = Math.min(1100, Math.floor((W * H) / 1400))
    let stars = st.stars as WStar[] | undefined
    if (!stars || stars.length !== count) {
      stars = st.stars = Array.from({ length: count }, () => {
        const z = Math.random()
        return { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z, pz: z, c: Math.random() }
      })
    }
    st.jump = Math.max(kick > 0.95 ? 1 : 0, ((st.jump as number) ?? 0) - dt * 2.2)
    const jump = st.jump as number
    fade(g, W, H, '#000', 0.3 + (1 - jump) * 0.15)
    // nebula
    g.globalCompositeOperation = 'lighter'
    for (let k = 0; k < 3; k++) {
      const nx = W / 2 + Math.sin(t * 0.07 + k * 2) * W * 0.3
      const ny = H / 2 + Math.cos(t * 0.05 + k * 1.3) * H * 0.3
      const r = Math.max(W, H) * (0.35 + 0.1 * Math.sin(t * 0.1 + k))
      const n = g.createRadialGradient(nx, ny, 0, nx, ny, r)
      n.addColorStop(0, rgba(k === 1 ? pal.accent2 : pal.accent, 0.025 + a.mid * 0.03))
      n.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = n
      g.fillRect(0, 0, W, H)
    }
    const speed = 0.12 + a.bass * a.bass * 1.4 + jump * 2.6
    const cx = W / 2 + Math.sin(t * 0.3) * W * 0.03
    const cy = H / 2 + Math.cos(t * 0.23) * H * 0.03
    const f = Math.max(W, H) * 0.5
    const roll = Math.sin(t * 0.15) * 0.15
    const cr = Math.cos(roll)
    const sr = Math.sin(roll)
    g.lineCap = 'round'
    for (const s of stars) {
      s.pz = s.z
      s.z -= speed * dt
      if (s.z <= 0.01) {
        s.x = Math.random() * 2 - 1
        s.y = Math.random() * 2 - 1
        s.z = s.pz = 1
      }
      const rx = s.x * cr - s.y * sr
      const ry = s.x * sr + s.y * cr
      const x = cx + (rx / s.z) * f * 0.5
      const y = cy + (ry / s.z) * f * 0.5
      const px = cx + (rx / s.pz) * f * 0.5
      const py = cy + (ry / s.pz) * f * 0.5
      if (x < -50 || x > W + 50 || y < -50 || y > H + 50) {
        s.z = 0
        continue
      }
      const b = 1 - s.z
      const color = s.c < 0.45 ? pal.accent : s.c < 0.85 ? pal.accent2 : '#ffffff'
      g.strokeStyle = rgba(color, Math.min(1, b * 1.2))
      g.lineWidth = Math.max(0.7, b * 4)
      g.beginPath()
      g.moveTo(px, py)
      g.lineTo(x, y)
      g.stroke()
      if (b > 0.6) {
        g.strokeStyle = `rgba(255,255,255,${(b - 0.6) * 2})`
        g.lineWidth = Math.max(0.5, b * 1.5)
        g.stroke()
      }
    }
    g.globalCompositeOperation = 'source-over'
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, Math.min(W, H) * (0.05 + jump * 0.18))
    core.addColorStop(0, `rgba(255,255,255,${0.18 + jump * 0.6})`)
    core.addColorStop(1, 'rgba(0,0,0,0)')
    g.globalCompositeOperation = 'lighter'
    g.fillStyle = core
    g.fillRect(0, 0, W, H)
    g.globalCompositeOperation = 'source-over'
  },
}

// ---------------------------------------------------------------------------
// Plasma: demoscene plasma with retro contour bands, zooming on the bass.
// ---------------------------------------------------------------------------
export const plasma: Engine = {
  id: 'plasma',
  name: 'Plasma',
  scale: 0.25,
  bloom: 0.25,
  draw({ g, W, H, a, pal, dt, kick, energy }, st) {
    const key = `${pal.accent}|${pal.accent2}|${pal.base}`
    if (st.lutKey !== key) {
      st.lutKey = key
      st.lut = lut([pal.base, mix(pal.accent, '#000', 0.4), pal.accent, mix(pal.accent, '#ffffff', 0.55), pal.accent2, mix(pal.accent2, '#000', 0.5), pal.base, mix(pal.accent2, '#000', 0.3), pal.accent2, mix(pal.accent2, '#ffffff', 0.5), pal.accent, mix(pal.accent, '#000', 0.5), pal.base])
    }
    const L = st.lut as Uint8Array
    st.time = ((st.time as number) ?? 0) + dt * (0.5 + energy * 2.5 + kick * 2)
    const T = st.time as number
    let img = st.img as ImageData | undefined
    if (!img || img.width !== W || img.height !== H) img = st.img = g.createImageData(W, H)
    const data = img.data
    const k = (0.045 + a.bass * 0.03) * (240 / Math.max(W, 1)) * 1.6
    const cx = W / 2 + Math.sin(T * 0.7) * W * 0.3
    const cy = H / 2 + Math.cos(T * 0.5) * H * 0.3
    const shift = (st.shift = (((st.shift as number) ?? 0) + dt * 30 * (1 + a.treble * 5)) % 256) as number
    const zoom = 1 - a.bass * 0.25
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const X = (x - W / 2) * zoom + W / 2
        const Y = (y - H / 2) * zoom + H / 2
        const dx = X - cx
        const dy = Y - cy
        const v =
          Math.sin(X * k + T) +
          Math.sin(Y * k * 1.3 + T * 1.2) +
          Math.sin((X + Y) * k * 0.7 + T * 0.6) +
          Math.sin(Math.sqrt(dx * dx + dy * dy) * k * 1.4 - T * 2)
        const idx = Math.floor(((v + 4) / 8) * 255 + shift) & 255
        const ci = idx * 3
        const edge = 0.85 + kick * 0.25
        const o = (y * W + x) * 4
        data[o] = Math.min(255, L[ci] * edge)
        data[o + 1] = Math.min(255, L[ci + 1] * edge)
        data[o + 2] = Math.min(255, L[ci + 2] * edge)
        data[o + 3] = 255
      }
    }
    g.putImageData(img, 0, 0)
  },
}

// ---------------------------------------------------------------------------
// Fireworks: rockets climb from a skyline and burst (peony, ring, willow, crossette) on beats.
// ---------------------------------------------------------------------------
interface Rocket { x: number; y: number; vx: number; vy: number; color: string; kind: number; size: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; decay: number; drag: number; grav: number; color: string; split: boolean; tw: boolean }
export const fireworks: Engine = {
  id: 'fireworks',
  name: 'Fireworks',
  scale: 1,
  bloom: 0.6,
  draw({ g, W, H, a, pal, t, dt }, st) {
    const rockets = (st.rockets as Rocket[]) ?? (st.rockets = [])
    const sparks = (st.sparks as Spark[]) ?? (st.sparks = [])
    st.since = ((st.since as number) ?? 0) + dt
    st.light = Math.max(0, ((st.light as number) ?? 0) - dt * 1.8)
    const S = Math.min(W, H)
    const launch = (power: number) => {
      const colors = [pal.accent, pal.accent2, '#ffffff', mix(pal.accent, pal.accent2, 0.5)]
      rockets.push({
        x: W * (0.12 + Math.random() * 0.76),
        y: H * 0.95,
        vx: (Math.random() - 0.5) * W * 0.05,
        vy: -H * (0.62 + Math.random() * 0.22 + power * 0.12),
        color: colors[Math.floor(Math.random() * colors.length)],
        kind: Math.floor(Math.random() * 4),
        size: 0.7 + power * 0.6,
      })
    }
    if (a.beat || (st.since as number) > 1.1) {
      st.since = 0
      launch(a.bass)
      if (a.bass > 0.6) launch(a.bass * 0.8)
    }
    const burst = (r: Rocket) => {
      const n = Math.floor(130 * r.size + 60)
      const sp = S * 0.75 * r.size
      st.light = Math.min(1, ((st.light as number) ?? 0) + 0.7)
      st.lightColor = r.color
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * TAU + Math.random() * 0.1
        let speed = sp * (0.55 + Math.random() * 0.45)
        if (r.kind === 1) speed = sp * 0.9 // ring
        const willow = r.kind === 2
        sparks.push({
          x: r.x,
          y: r.y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed * (r.kind === 1 ? 0.45 : 1),
          life: 1,
          decay: willow ? 0.32 : 0.6 + Math.random() * 0.3,
          drag: willow ? 2.6 : 1.3,
          grav: willow ? H * 0.12 : H * 0.22,
          color: willow ? mix('#ffd27a', r.color, 0.2) : Math.random() < 0.12 ? '#ffffff' : r.color,
          split: r.kind === 3 && i % 6 === 0,
          tw: Math.random() < 0.3,
        })
      }
    }
    // sky
    const sky = g.createLinearGradient(0, 0, 0, H)
    sky.addColorStop(0, 'rgba(0,0,0,0.32)')
    sky.addColorStop(1, rgba(pal.base, 0.32))
    g.fillStyle = sky
    g.fillRect(0, 0, W, H)
    g.globalCompositeOperation = 'lighter'
    g.lineCap = 'round'
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i]
      const ox = r.x
      const oy = r.y
      r.vy += H * 0.55 * dt
      r.x += r.vx * dt
      r.y += r.vy * dt
      g.strokeStyle = rgba('#ffd9a0', 0.9)
      g.lineWidth = 2
      g.beginPath()
      g.moveTo(ox, oy)
      g.lineTo(r.x, r.y)
      g.stroke()
      if (Math.random() < 0.6) sparks.push({ x: r.x, y: r.y, vx: (Math.random() - 0.5) * 30, vy: Math.random() * 40, life: 0.5, decay: 1.6, drag: 2, grav: H * 0.1, color: '#ffb060', split: false, tw: false })
      if (r.vy > -H * 0.05) {
        burst(r)
        rockets.splice(i, 1)
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]
      const ox = s.x
      const oy = s.y
      s.vx *= 1 - dt * s.drag
      s.vy = s.vy * (1 - dt * s.drag) + s.grav * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.life -= dt * s.decay
      if (s.split && s.life < 0.55) {
        s.split = false
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * TAU + Math.random()
          sparks.push({ x: s.x, y: s.y, vx: Math.cos(ang) * S * 0.12, vy: Math.sin(ang) * S * 0.12, life: 0.6, decay: 1, drag: 1.5, grav: H * 0.2, color: '#ffffff', split: false, tw: true })
        }
      }
      if (s.life <= 0 || s.y > H) {
        sparks.splice(i, 1)
        continue
      }
      const alpha = s.tw ? s.life * (0.4 + Math.random() * 0.6) : s.life
      g.strokeStyle = rgba(s.color, alpha)
      g.lineWidth = 1 + s.life * 2.2
      g.beginPath()
      g.moveTo(ox, oy)
      g.lineTo(s.x, s.y)
      g.stroke()
    }
    if (sparks.length > 5000) sparks.splice(0, sparks.length - 5000)
    g.globalCompositeOperation = 'source-over'
    // skyline lit by the bursts
    let city = st.city as number[] | undefined
    if (!city || st.cityW !== W) {
      const r = rng(42)
      city = []
      let x = 0
      while (x < W) {
        const w = W * (0.03 + r() * 0.05)
        city.push(x, w, H * (0.05 + r() * 0.14))
        x += w
      }
      st.city = city
      st.cityW = W
    }
    const light = st.light as number
    const glow = g.createLinearGradient(0, H * 0.55, 0, H)
    glow.addColorStop(0, 'rgba(0,0,0,0)')
    glow.addColorStop(1, rgba((st.lightColor as string) ?? pal.accent, light * 0.35))
    g.fillStyle = glow
    g.fillRect(0, H * 0.55, W, H * 0.45)
    g.fillStyle = '#030308'
    for (let i = 0; i < city.length; i += 3) g.fillRect(city[i], H - city[i + 2], city[i + 1] + 1, city[i + 2])
    const r2 = rng(7)
    g.fillStyle = rgba('#ffd88a', 0.55)
    for (let i = 0; i < city.length; i += 3) {
      for (let y = H - city[i + 2] + 6; y < H - 6; y += 9) {
        for (let x = city[i] + 4; x < city[i] + city[i + 1] - 4; x += 8) {
          if (r2() < 0.18 + 0.1 * Math.sin(t * 0.2 + i)) g.fillRect(x, y, 3, 4)
        }
      }
    }
  },
}

// ---------------------------------------------------------------------------
// Galaxy: a tilted spiral seen in 3D, warm core to colored arms, dark dust lanes.
// ---------------------------------------------------------------------------
interface GStar { r: number; a: number; y: number; size: number; kind: number }
export const galaxy: Engine = {
  id: 'galaxy',
  name: 'Galaxy',
  scale: 1,
  bloom: 0.55,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    let stars = st.stars as GStar[] | undefined
    if (!stars) {
      const r = rng(9)
      stars = st.stars = Array.from({ length: 2600 }, (_, i) => {
        const arm = i % 4
        const rr = Math.pow(r(), 0.55)
        const dust = i % 7 === 0
        return { r: rr, a: arm * (TAU / 4) + rr * 6 + (r() - 0.5) * (0.5 + rr * 0.4), y: (r() - 0.5) * 0.08 * (1 - rr), size: r() * 1.6 + 0.4, kind: dust ? 3 : rr < 0.18 ? 0 : r() < 0.6 ? 1 : 2 }
      })
      const r3 = rng(3)
      st.bg = Array.from({ length: 220 }, () => [r3(), r3(), r3()])
    }
    st.wave = (((st.wave as number) ?? 2) + dt * 0.6)
    if (a.beat) st.wave = 0
    const front = st.wave as number
    g.fillStyle = 'rgba(0,0,0,0.45)'
    g.fillRect(0, 0, W, H)
    for (const [x, y, b] of st.bg as number[][]) {
      g.fillStyle = `rgba(255,255,255,${0.15 + b * 0.35 * (0.6 + 0.4 * Math.sin(t * 2 + x * 50))})`
      g.fillRect(x * W, y * H, 1.2, 1.2)
    }
    const cx = W / 2
    const cy = H / 2
    const R = Math.min(W, H) * 0.5
    const tilt = 0.42 + Math.sin(t * 0.1) * 0.15
    const ct = Math.cos(tilt * Math.PI * 0.5)
    const spin = 0.12 + a.bass * 1.2
    const colors = ['#fff1d6', pal.accent, pal.accent2]
    g.globalCompositeOperation = 'lighter'
    for (const s of stars) {
      s.a += (spin * dt) / Math.sqrt(s.r + 0.08)
      const x3 = Math.cos(s.a) * s.r
      const z3 = Math.sin(s.a) * s.r
      const v = band(a.freq, Math.floor(s.r * 36), 36)
      const lift = 1 + v * 0.08
      const x = cx + x3 * R * lift
      const y = cy + (z3 * ct + s.y) * R * lift
      const wave = Math.max(0, 1 - Math.abs(s.r - front) * 8)
      if (s.kind === 3) {
        g.globalCompositeOperation = 'source-over'
        g.fillStyle = 'rgba(0,0,0,0.5)'
        g.fillRect(x - 2, y - 1, 4, 2)
        g.globalCompositeOperation = 'lighter'
        continue
      }
      g.fillStyle = rgba(colors[s.kind], 0.3 + v * 0.5 + wave * 0.6)
      const sz = s.size * (1 + v * 1.5 + wave * 2)
      g.fillRect(x - sz / 2, y - sz / 2, sz, sz)
    }
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, R * (0.3 + a.bass * 0.15 + kick * 0.1))
    core.addColorStop(0, 'rgba(255,245,225,0.9)')
    core.addColorStop(0.25, rgba(pal.accent, 0.5))
    core.addColorStop(1, 'rgba(0,0,0,0)')
    g.save()
    g.translate(cx, cy)
    g.scale(1, ct * 0.9 + 0.1)
    g.translate(-cx, -cy)
    g.fillStyle = core
    g.globalAlpha = 0.55 + a.bass * 0.45
    g.fillRect(0, 0, W, H)
    g.restore()
    g.globalAlpha = 1
    g.globalCompositeOperation = 'source-over'
  },
}

// ---------------------------------------------------------------------------
// Hex Tunnel: a polygon tunnel of neon-edged panels rushing at you; the shape morphs.
// ---------------------------------------------------------------------------
export const tunnel: Engine = {
  id: 'tunnel',
  name: 'Hex Tunnel',
  scale: 1,
  bloom: 0.5,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    const RINGS = 26
    st.z = (((st.z as number) ?? 0) + dt * (0.7 + a.bass * 3 + kick * 2)) % 1
    const z0 = st.z as number
    const sidesF = 3 + ((Math.sin(t * 0.12) + 1) / 2) * 5
    const sides = Math.round(sidesF)
    g.fillStyle = '#000'
    g.fillRect(0, 0, W, H)
    const cx = W / 2 + Math.sin(t * 0.6) * W * 0.07
    const cy = H / 2 + Math.cos(t * 0.45) * H * 0.07
    const f = Math.min(W, H) * 0.32
    const v = bands(st, 'v', a.freq, RINGS, dt)
    const ringPts = (r: number) => {
      const z = r - z0
      const rad = f / Math.max(0.05, z * 0.3)
      const rot = z * 0.16 + t * 0.35
      const pts: [number, number][] = []
      for (let k = 0; k < sides; k++) {
        const ang = (k / sides) * TAU + rot
        pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad])
      }
      return { z, rad, pts }
    }
    let outer = ringPts(RINGS + 1)
    for (let r = RINGS; r >= 1; r--) {
      const inner = ringPts(r)
      if (inner.rad > Math.hypot(W, H) * 2) {
        outer = inner
        continue
      }
      const fog = Math.max(0, 1 - inner.z / RINGS)
      const lv = v[RINGS - r]
      for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides
        const panel = (k + r) % 2 ? pal.accent : pal.accent2
        g.fillStyle = mix('#050508', panel, (0.12 + lv * 0.35) * fog)
        g.beginPath()
        g.moveTo(outer.pts[k][0], outer.pts[k][1])
        g.lineTo(outer.pts[k2][0], outer.pts[k2][1])
        g.lineTo(inner.pts[k2][0], inner.pts[k2][1])
        g.lineTo(inner.pts[k][0], inner.pts[k][1])
        g.closePath()
        g.fill()
      }
      g.strokeStyle = rgba(kick > 0.7 && r < 6 ? '#ffffff' : r % 2 ? pal.accent : pal.accent2, Math.min(1, fog * (0.4 + lv)))
      g.lineWidth = Math.max(1, (inner.rad / f) * (1.5 + lv * 4))
      g.beginPath()
      inner.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      g.closePath()
      g.stroke()
      outer = inner
    }
    const vp = g.createRadialGradient(cx, cy, 0, cx, cy, f * 0.9)
    vp.addColorStop(0, `rgba(255,255,255,${0.5 + kick * 0.5})`)
    vp.addColorStop(0.3, rgba(pal.accent2, 0.35))
    vp.addColorStop(1, 'rgba(0,0,0,0)')
    g.globalCompositeOperation = 'lighter'
    g.fillStyle = vp
    g.fillRect(0, 0, W, H)
    g.globalCompositeOperation = 'source-over'
  },
}

// ---------------------------------------------------------------------------
// Lava: a lava lamp of metaballs that merge and split; each blob swells with its band.
// ---------------------------------------------------------------------------
export const lava: Engine = {
  id: 'lava',
  name: 'Lava',
  scale: 0.34,
  bloom: 0.4,
  draw({ g, W, H, a, pal, t, dt, kick }, st) {
    const key = `${pal.accent}|${pal.accent2}|${pal.base}`
    if (st.lk !== key) {
      st.lk = key
      st.top = toRgb(pal.accent2)
      st.bot = toRgb(pal.accent)
      st.bg = toRgb(pal.base)
    }
    const top = st.top as number[]
    const bot = st.bot as number[]
    const base = st.bg as number[]
    const N = 8
    const v = bands(st, 'v', a.freq, N, dt, 1.2)
    let img = st.img as ImageData | undefined
    if (!img || img.width !== W || img.height !== H) img = st.img = g.createImageData(W, H)
    const data = img.data
    const S = Math.min(W, H)
    const bx: number[] = []
    const by: number[] = []
    const br: number[] = []
    for (let i = 0; i < N; i++) {
      const sp = 0.08 + i * 0.013
      bx.push(W / 2 + Math.sin(t * sp * 1.7 + i * 2.1) * W * 0.34)
      by.push(H / 2 + Math.sin(t * sp + i * 1.3) * H * 0.4)
      const r = S * (0.065 + v[i] * 0.06 + kick * 0.01)
      br.push(r * r)
    }
    for (let y = 0; y < H; y++) {
      const fy = y / H
      for (let x = 0; x < W; x++) {
        let f = 0
        for (let i = 0; i < N; i++) {
          const dx = x - bx[i]
          const dy = y - by[i]
          f += br[i] / (dx * dx + dy * dy + 1)
        }
        const o = (y * W + x) * 4
        if (f < 0.75) {
          const glow = f / 0.75
          const k = glow * glow * glow * 0.45
          data[o] = base[0] + (bot[0] - base[0]) * k
          data[o + 1] = base[1] + (bot[1] - base[1]) * k
          data[o + 2] = base[2] + (bot[2] - base[2]) * k
        } else {
          const inner = Math.min(1, (f - 0.75) * 0.8)
          const rim = f < 1.05 ? Math.pow(1 - (f - 0.75) / 0.3, 2) : 0
          const k = 0.55 + inner * 0.35
          data[o] = Math.min(255, (top[0] * (1 - fy) + bot[0] * fy) * k + rim * 120)
          data[o + 1] = Math.min(255, (top[1] * (1 - fy) + bot[1] * fy) * k + rim * 120)
          data[o + 2] = Math.min(255, (top[2] * (1 - fy) + bot[2] * fy) * k + rim * 120)
        }
        data[o + 3] = 255
      }
    }
    g.putImageData(img, 0, 0)
  },
}
