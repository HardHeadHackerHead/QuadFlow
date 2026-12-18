import { useEffect, useRef } from 'react'
import { lyricNow, useLyricNow } from './lyricNow'
import { audioFrame, usePlayer } from './player'
import { engineById } from './viz/engines'
import { newSurface, renderFrame } from './viz/pipeline'

/** One visualizer mode drawing into a canvas, with optional karaoke lyrics on top. */
export function EngineCanvas({ mode, visible, lyrics, className }: { mode: string; visible: boolean; lyrics?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const palette = usePlayer((s) => s.palette)
  const cover = usePlayer((s) => s.cover)
  const engine = engineById(mode)

  const coverImg = useRef<HTMLImageElement | null>(null)
  useEffect(() => {
    if (!cover) {
      coverImg.current = null
      return
    }
    const img = new Image()
    img.src = cover
    coverImg.current = img
  }, [cover])

  useEffect(() => {
    const c = canvas.current
    if (!c || !visible) return
    const surface = newSurface()
    const start = performance.now()
    let last = start
    let raf = 0
    const loop = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = Math.max(1, Math.round(c.clientWidth * dpr))
      const H = Math.max(1, Math.round(c.clientHeight * dpr))
      if (c.width !== W || c.height !== H) {
        c.width = W
        c.height = H
      }
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const ly = lyricNow()
      try {
        renderFrame(c, surface, engine, {
          a: audioFrame(now),
          pal: palette,
          t: (now - start) / 1000,
          dt,
          cover: coverImg.current,
          lyric: ly.line || ly.title,
          lyricNext: ly.next,
          lyricProgress: ly.line ? ly.progress : 0,
        })
      } catch (e) {
        console.error('[music] visualizer mode failed', engine.id, e)
        return
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [engine, palette, visible])

  return (
    <>
      <canvas ref={canvas} className={className} />
      {lyrics && engine.id !== 'lyrics' && <LyricOverlay />}
    </>
  )
}

function LyricOverlay() {
  const { line, next } = useLyricNow()
  if (!line && !next) return null
  return (
    <div className="qf-viz__lyrics" aria-live="polite">
      <div key={line} className="qf-viz__lyrics-line">
        {line}
      </div>
      {next && <div className="qf-viz__lyrics-next">{next}</div>}
    </div>
  )
}
