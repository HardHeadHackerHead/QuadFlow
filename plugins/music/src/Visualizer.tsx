import { useEffect, useRef } from 'react'
import { audioFrame, usePlayer } from './player'

export type AmbientStyle = 'bars' | 'wave'

/**
 * The player's ambient visualizer: mirrored spectrum bars (or a waveform) in the cover's colors.
 * Animates only while visible and playing; settles to a quiet frame otherwise.
 */
export function Visualizer({
  style,
  active,
  bars = 64,
  className,
  progress,
}: {
  style: AmbientStyle
  active: boolean
  bars?: number
  className?: string
  /** Seek preview (seconds) while dragging; otherwise the playback position colors the played part. */
  progress?: number | null
}) {
  const previewRef = useRef<number | null>(null)
  previewRef.current = progress ?? null
  const ref = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const palette = usePlayer((s) => s.palette)
  // while paused, redraw when the position changes (a seek)
  const pausedAt = usePlayer((s) => (s.playing ? -1 : Math.round(s.time * 4)))

  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    let raf = 0
    let last = performance.now()
    const vals = new Float32Array(bars)
    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = Math.max(1, Math.round(canvas.clientWidth * dpr))
      const H = Math.max(1, Math.round(canvas.clientHeight * dpr))
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W
        canvas.height = H
      }
      const a = audioFrame(now)
      g.clearRect(0, 0, W, H)
      const grad = g.createLinearGradient(0, 0, W, 0)
      grad.addColorStop(0, palette.accent)
      grad.addColorStop(1, palette.accent2)
      const st = usePlayer.getState()
      const pos = previewRef.current ?? st.time
      const played = st.duration > 0 ? Math.min(1, pos / st.duration) * W : 0
      const rest = 'rgba(255,255,255,0.22)'
      if (style === 'wave') {
        const n = 512
        const path = () => {
          g.beginPath()
          for (let i = 0; i < n; i++) {
            const x = (i / (n - 1)) * W
            const y = H / 2 + ((a.wave[Math.floor((i / n) * a.wave.length)] - 128) / 128) * H * 0.45
            if (i === 0) g.moveTo(x, y)
            else g.lineTo(x, y)
          }
        }
        g.lineWidth = Math.max(1.5, H / 18)
        for (const [x0, x1, color] of [[0, played, grad], [played, W, rest]] as const) {
          g.save()
          g.beginPath()
          g.rect(x0, 0, x1 - x0, H)
          g.clip()
          g.strokeStyle = color
          path()
          g.stroke()
          g.restore()
        }
      } else {
        const top = a.freq.length * 0.7
        const gap = Math.max(2, W / bars / 3.5)
        const bw = W / bars - gap
        for (let i = 0; i < bars; i++) {
          // lows in the middle, mirrored out to the edges
          const j = Math.abs(i - (bars - 1) / 2) / (bars / 2)
          const lo = Math.floor(Math.pow(top, j))
          const hi = Math.max(lo + 1, Math.floor(Math.pow(top, Math.min(1, j + 1 / bars))))
          let m = 0
          for (let k = lo; k < hi && k < a.freq.length; k++) m = Math.max(m, a.freq[k])
          vals[i] = Math.max(m / 255, vals[i] - dt * 2.2)
          const h = Math.max(H * 0.12, vals[i] * H * 0.92)
          const x = i * (bw + gap) + gap / 2
          const r = Math.min(bw / 2, 3 * dpr)
          g.fillStyle = x + bw / 2 <= played ? grad : rest
          g.globalAlpha = x + bw / 2 <= played ? 0.55 + vals[i] * 0.45 : 0.6 + vals[i] * 0.4
          g.beginPath()
          g.roundRect(x, (H - h) / 2, bw, h, r)
          g.fill()
        }
        g.globalAlpha = 1
      }
      if (active && (playing || vals.some((v) => v > 0.01))) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [style, active, playing, bars, palette, progress, pausedAt])

  return <canvas ref={ref} className={className} aria-hidden="true" />
}
