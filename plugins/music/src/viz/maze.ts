/**
 * Maze: a first-person walk through a random maze, keeping a hand on the right wall like the old
 * screensavers did. The walls are an equalizer (each screen column lit by a part of the spectrum),
 * the walk speeds up with the bass, beats flash the ceiling, and reaching the glowing exit builds
 * a new maze.
 */
import { band, mix, rgba, type Engine } from './util'
import { DX, DY, isOpen, makeMaze, nextDir, type Grid } from './mazeGen'

interface Maze {
  grid: Grid
  size: number
  x: number
  y: number
  dir: number // 0 E, 1 S, 2 W, 3 N
  angle: number
  // current action
  act: 'move' | 'turn'
  from: number
  to: number
  p: number
  goalX: number
  goalY: number
  won: number
  seen: Set<number>
}

function newMaze(): Maze {
  const n = 9
  const { grid, size } = makeMaze(n)
  const dir = grid[1 * size + 2] === 0 ? 0 : 1
  return { grid, size, x: 1, y: 1, dir, angle: dir * (Math.PI / 2), act: 'move', from: 0, to: 0, p: 1, goalX: size - 2, goalY: size - 2, won: 0, seen: new Set([size + 1]) }
}

const open = (m: Maze, x: number, y: number) => isOpen(m.grid, m.size, x, y)

/** Next action at a tile centre: turn toward the right-hand-rule direction, or step forward. */
function decide(m: Maze, justTurned: boolean) {
  const nd = justTurned ? m.dir : nextDir(m.grid, m.size, m.x, m.y, m.dir)
  if (nd !== m.dir) {
    let delta = nd - m.dir
    if (delta === 3) delta = -1
    if (delta === -3) delta = 1
    m.act = 'turn'
    m.from = m.angle
    m.to = m.angle + delta * (Math.PI / 2)
    m.dir = nd
  } else {
    m.act = 'move'
    m.from = 0
    m.to = 1
  }
  m.p = 0
}

export const maze: Engine = {
  id: 'maze',
  name: 'Maze',
  scale: 0.5,
  bloom: 0.4,
  draw({ g, W, H, a, pal, dt }, st) {
    let m = st.maze as Maze | undefined
    if (!m) m = st.maze = newMaze()
    const speed = 1.6 + a.bass * 3.5
    // advance
    if (m.won > 0) {
      m.won -= dt
      if (m.won <= 0) m = st.maze = newMaze()
    } else {
      m.p += dt * speed * (m.act === 'turn' ? 1.4 : 1)
      if (m.p >= 1) {
        if (m.act === 'move' && m.to === 1) {
          m.x += DX[m.dir]
          m.y += DY[m.dir]
          m.seen.add(m.y * m.size + m.x)
          if (m.x === m.goalX && m.y === m.goalY) m.won = 1.6
        }
        const turned = m.act === 'turn'
        if (turned) m.angle = m.to
        decide(m, turned)
      }
    }
    const ease = (t: number) => t * t * (3 - 2 * t)
    const p = ease(Math.min(1, m.p))
    let px = m.x + 0.5
    let py = m.y + 0.5
    let ang = m.angle
    if (m.act === 'move' && m.won <= 0) {
      px += DX[m.dir] * p
      py += DY[m.dir] * p
    } else if (m.act === 'turn') ang = m.from + (m.to - m.from) * p

    // sky and floor
    st.flash = Math.max(a.beat ? 1 : 0, ((st.flash as number) ?? 0) - dt * 3)
    const flash = st.flash as number
    const ceil = g.createLinearGradient(0, 0, 0, H / 2)
    ceil.addColorStop(0, pal.base)
    ceil.addColorStop(1, '#000')
    g.fillStyle = ceil
    g.fillRect(0, 0, W, H / 2)
    if (flash > 0) {
      g.globalAlpha = flash * 0.35
      g.fillStyle = pal.accent2
      g.fillRect(0, 0, W, H / 2)
      g.globalAlpha = 1
    }
    const floor = g.createLinearGradient(0, H / 2, 0, H)
    floor.addColorStop(0, '#000')
    floor.addColorStop(1, '#1a1a22')
    g.fillStyle = floor
    g.fillRect(0, H / 2, W, H / 2)
    // floor grid lines toward the horizon
    g.strokeStyle = 'rgba(255,255,255,0.06)'
    g.lineWidth = 1
    for (let k = 1; k < 12; k++) {
      const y = H / 2 + (H / 2) * Math.pow(k / 12, 2)
      g.beginPath()
      g.moveTo(0, y)
      g.lineTo(W, y)
      g.stroke()
    }

    const fogColor = mix(pal.base, '#000', 0.4)
    // ceiling lights: a row of panels down the corridor's middle, flashing on beats
    for (let k = 1; k < 9; k++) {
      const z = k - (m.act === 'move' ? p : 0)
      const y = H / 2 - (H / 2) / (z + 0.6)
      const w = (W * 0.12) / (z + 0.6)
      g.fillStyle = rgba(pal.accent2, Math.max(0, (0.25 + flash * 0.6) * (1 - z / 9)))
      g.fillRect(W / 2 - w / 2, y, w, Math.max(1, w * 0.12))
    }
    // walls: one ray per column (DDA)
    const dirX = Math.cos(ang)
    const dirY = Math.sin(ang)
    const planeX = -dirY * 0.7
    const planeY = dirX * 0.7
    const zbuf = (st.z as Float32Array | undefined)?.length === W ? (st.z as Float32Array) : (st.z = new Float32Array(W)) as Float32Array
    for (let x = 0; x < W; x++) {
      const cam = (2 * x) / W - 1
      const rx = dirX + planeX * cam
      const ry = dirY + planeY * cam
      let mx = Math.floor(px)
      let my = Math.floor(py)
      const ddx = Math.abs(1 / rx)
      const ddy = Math.abs(1 / ry)
      const sx = rx < 0 ? -1 : 1
      const sy = ry < 0 ? -1 : 1
      let sdx = rx < 0 ? (px - mx) * ddx : (mx + 1 - px) * ddx
      let sdy = ry < 0 ? (py - my) * ddy : (my + 1 - py) * ddy
      let side = 0
      for (let guard = 0; guard < 64; guard++) {
        if (sdx < sdy) {
          sdx += ddx
          mx += sx
          side = 0
        } else {
          sdy += ddy
          my += sy
          side = 1
        }
        if (!open(m, mx, my)) break
      }
      const dist = Math.max(0.05, side === 0 ? sdx - ddx : sdy - ddy)
      zbuf[x] = dist
      const h = Math.min(H * 4, H / dist)
      const top = (H - h) / 2
      let hit = side === 0 ? py + dist * ry : px + dist * rx
      hit -= Math.floor(hit)
      const shade = Math.max(0.12, 1 - dist / 9)
      // stone base, lighter toward the middle of each block
      const course = 0.85 + 0.15 * Math.sin(hit * Math.PI * 2)
      g.globalAlpha = shade * (side ? 0.6 : 0.85) * course
      g.fillStyle = side ? '#3b3546' : '#514858'
      g.fillRect(x, top, 1, h)
      // equalizer: a soft glow up the wall with a neon line on top
      const v = band(a.freq, Math.floor((x / W) * 40), 40)
      const lit = h * v * 0.9
      const color = side ? pal.accent2 : pal.accent
      g.fillStyle = color
      g.globalAlpha = shade * 0.28
      g.fillRect(x, top + h - lit, 1, lit)
      g.globalAlpha = shade
      g.fillRect(x, top + h - lit - Math.max(1, h / 60), 1, Math.max(1, h / 60))
      // mortar: seams and courses
      g.globalAlpha = shade * 0.7
      g.fillStyle = '#000'
      if (hit < 0.03 || Math.abs(hit - 0.5) < 0.015) g.fillRect(x, top, 1, h)
      for (let k = 1; k < 4; k++) g.fillRect(x, top + (h * k) / 4, 1, Math.max(1, h / 120))
      // fog toward the distance
      const fog = Math.min(0.85, dist / 10)
      g.globalAlpha = fog
      g.fillStyle = fogColor
      g.fillRect(x, top, 1, h)
    }
    g.globalAlpha = 1

    // the exit: a glowing orb
    const gx = m.goalX + 0.5 - px
    const gy = m.goalY + 0.5 - py
    const inv = 1 / (planeX * dirY - dirX * planeY)
    const tx = inv * (dirY * gx - dirX * gy)
    const tz = inv * (-planeY * gx + planeX * gy)
    if (tz > 0.2) {
      const sxp = Math.floor((W / 2) * (1 + tx / tz))
      const r = (H / tz) * (0.18 + a.bass * 0.08)
      if (sxp > -r && sxp < W + r && (zbuf[Math.max(0, Math.min(W - 1, sxp))] ?? 0) > tz) {
        const gr = g.createRadialGradient(sxp, H / 2, 0, sxp, H / 2, r)
        gr.addColorStop(0, '#fff')
        gr.addColorStop(0.35, pal.accent2)
        gr.addColorStop(1, 'rgba(0,0,0,0)')
        g.fillStyle = gr
        g.fillRect(sxp - r, H / 2 - r, r * 2, r * 2)
      }
    }
    // minimap of what has been explored
    const cell = Math.max(2, Math.floor((Math.min(W, H) * 0.3) / m.size))
    const mx0 = Math.floor(W * 0.03)
    const my0 = Math.floor(H * 0.04)
    g.fillStyle = 'rgba(0,0,0,0.45)'
    g.fillRect(mx0 - cell, my0 - cell, cell * (m.size + 2), cell * (m.size + 2))
    g.fillStyle = rgba(pal.accent, 0.55)
    for (const k of m.seen) g.fillRect(mx0 + (k % m.size) * cell, my0 + Math.floor(k / m.size) * cell, cell, cell)
    g.fillStyle = pal.accent2
    g.fillRect(mx0 + m.goalX * cell - cell / 2, my0 + m.goalY * cell - cell / 2, cell * 2, cell * 2)
    g.fillStyle = '#fff'
    g.beginPath()
    const mxp = mx0 + px * cell
    const myp = my0 + py * cell
    g.moveTo(mxp + Math.cos(ang) * cell * 1.6, myp + Math.sin(ang) * cell * 1.6)
    g.lineTo(mxp + Math.cos(ang + 2.4) * cell, myp + Math.sin(ang + 2.4) * cell)
    g.lineTo(mxp + Math.cos(ang - 2.4) * cell, myp + Math.sin(ang - 2.4) * cell)
    g.fill()

    if (m.won > 0) {
      g.globalAlpha = Math.min(1, 1.6 - m.won)
      g.fillStyle = '#fff'
      g.fillRect(0, 0, W, H)
      g.globalAlpha = 1
    }
  },
}
