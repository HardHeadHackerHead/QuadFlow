import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'
import type { MiniWidgetProps } from '@quadflow/plugin-api'
import { I, Svg } from './icons'
import { audioFrame, next, togglePlay, usePlayer } from './player'
import { paletteVars } from './MusicTile'

/** Four tiny live bars in the cover's color. */
function Bars() {
  const ref = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const accent = usePlayer((s) => s.palette.accent)
  useEffect(() => {
    const c = ref.current
    const g = c?.getContext('2d')
    if (!c || !g) return
    const v = new Float32Array(4)
    const bands: [number, number][] = [[2, 6], [8, 24], [30, 90], [100, 300]]
    let raf = 0
    const draw = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      c.width = 16 * dpr
      c.height = 14 * dpr
      const a = audioFrame(now)
      g.clearRect(0, 0, c.width, c.height)
      g.fillStyle = accent
      bands.forEach(([lo, hi], i) => {
        let m = 0
        for (let k = lo; k < hi && k < a.freq.length; k++) m = Math.max(m, a.freq[k])
        v[i] = Math.max(m / 255, v[i] * 0.85)
        const h = Math.max(2 * dpr, v[i] * c.height)
        g.fillRect(i * 4 * dpr, c.height - h, 3 * dpr, h)
      })
      if (playing || v.some((x) => x > 0.02)) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [playing, accent])
  return <canvas ref={ref} className="qf-music-mini__bars" style={{ width: 16, height: 14 }} aria-hidden="true" />
}

/** Toolbar mini player: cover, live bars, the title, play/pause and next. Clicking elsewhere opens the tile. */
export default function MusicMiniWidget(_: MiniWidgetProps) {
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const cover = usePlayer((s) => s.cover)
  const palette = usePlayer((s) => s.palette)
  const track = usePlayer((s) => s.tracks.find((t) => t.key === s.current) ?? null)
  const stop = (e: MouseEvent | PointerEvent) => e.stopPropagation()
  const act = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }
  return (
    <span
      className={`qf-music-mini${playing ? ' is-playing' : ''}`}
      style={paletteVars(palette)}
      data-testid="music-mini"
      title={track ? `${playing ? 'Playing' : 'Paused'}: ${track.title} — ${track.artist}` : 'Music'}
    >
      {cover ? <img className="qf-music-mini__cover" src={cover} alt="" /> : <Bars />}
      {cover && <Bars />}
      <span className="qf-music-mini__title">{track?.title ?? 'Music'}</span>
      <button className="qf-music-mini__btn" aria-label={playing ? 'Pause' : 'Play'} onPointerDown={stop} onClick={act(togglePlay)}>
        {loading ? <span className="qf-music__spin qf-music__spin--sm" /> : <Svg d={playing ? I.pause : I.play} size={11} fill />}
      </button>
      <button className="qf-music-mini__btn" aria-label="Next" onPointerDown={stop} onClick={act(next)}>
        <Svg d={I.next} size={11} fill />
      </button>
    </span>
  )
}
