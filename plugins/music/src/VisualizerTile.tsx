import { useEffect, useRef, useState } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { I, Svg } from './icons'
import { EngineCanvas } from './EngineCanvas'
import { next, previous, setVizMode, togglePlay, usePlayer } from './player'
import { paletteVars } from './MusicTile'
import { ENGINES, engineById } from './viz/engines'

const AUTO_SECONDS = 30

/**
 * The full visualizer: one mode at a time on a black stage, a title card on every new song,
 * controls on hover. ←/→ change mode, Space plays/pauses, F full screen, A auto-cycles, L lyrics.
 */
export default function VisualizerTile({ instance, visible, setState, setTitle }: TileProps) {
  const saved = (instance.state ?? {}) as { auto?: boolean; lyrics?: boolean }
  const mode = engineById(usePlayer((s) => s.vizMode)).id
  const [auto, setAuto] = useState(saved.auto ?? false)
  const [showLyrics, setShowLyrics] = useState(saved.lyrics ?? true)
  const [card, setCard] = useState(false)
  const [idle, setIdle] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const track = usePlayer((s) => s.tracks.find((t) => t.key === s.current) ?? null)
  const playing = usePlayer((s) => s.playing)
  const palette = usePlayer((s) => s.palette)
  const engine = engineById(mode)

  const persist = (_m: string, a: boolean, l = showLyrics) => setState({ auto: a, lyrics: l })
  const step = (d: 1 | -1) => {
    const i = ENGINES.findIndex((e) => e.id === mode)
    const m = ENGINES[(i + d + ENGINES.length) % ENGINES.length].id
    setVizMode(m)
    flashName()
  }
  const [nameShown, setNameShown] = useState(false)
  const nameTimer = useRef<number>(0)
  const flashName = () => {
    setNameShown(true)
    window.clearTimeout(nameTimer.current)
    nameTimer.current = window.setTimeout(() => setNameShown(false), 1600)
  }

  useEffect(() => setTitle(`Visualizer · ${engine.name}`), [engine.name, setTitle])

  // title card on each new song
  useEffect(() => {
    if (!track) return
    setCard(true)
    const t = window.setTimeout(() => setCard(false), 5000)
    return () => window.clearTimeout(t)
  }, [track?.key])

  // auto-cycle
  useEffect(() => {
    if (!auto || !visible) return
    const t = window.setInterval(() => step(1), AUTO_SECONDS * 1000)
    return () => window.clearInterval(t)
  })

  // hide the cursor and controls when the mouse rests
  useEffect(() => {
    const el = root.current
    if (!el) return
    let t = 0
    const wake = () => {
      setIdle(false)
      window.clearTimeout(t)
      t = window.setTimeout(() => setIdle(true), 2500)
    }
    wake()
    el.addEventListener('pointermove', wake)
    return () => {
      el.removeEventListener('pointermove', wake)
      window.clearTimeout(t)
    }
  }, [])

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void root.current?.requestFullscreen().catch(() => undefined)
  }

  return (
    <div
      ref={root}
      className={`qf-viz${idle ? ' is-idle' : ''}`}
      style={paletteVars(palette)}
      tabIndex={0}
      data-testid="music-visualizer"
      onDoubleClick={fullscreen}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') step(1)
        else if (e.key === 'ArrowLeft') step(-1)
        else if (e.key === ' ') togglePlay()
        else if (e.key === 'f' || e.key === 'F') fullscreen()
        else if (e.key === 'l' || e.key === 'L') {
          setShowLyrics(!showLyrics)
          persist(mode, auto, !showLyrics)
        } else if (e.key === 'a' || e.key === 'A') {
          setAuto(!auto)
          persist(mode, !auto)
        } else return
        e.preventDefault()
      }}
    >
      <EngineCanvas mode={mode} visible={visible} lyrics={showLyrics} className="qf-viz__canvas" />
      <div className={`qf-viz__card${card ? ' is-shown' : ''}`} aria-live="polite">
        {track && (
          <>
            <div className="qf-viz__card-title">{track.title}</div>
            <div className="qf-viz__card-artist">{track.artist}</div>
          </>
        )}
      </div>
      <div className={`qf-viz__mode${nameShown ? ' is-shown' : ''}`}>{engine.name}</div>
      {!playing && (
        <button className="qf-viz__paused" onClick={togglePlay} aria-label="Play">
          <Svg d={I.play} size={28} fill />
        </button>
      )}
      <div className="qf-viz__bar">
        <div className="qf-viz__now">
          <span className="qf-viz__now-title">{track?.title ?? 'Nothing playing'}</span>
          <span className="qf-viz__now-artist">{track?.artist ?? ''}</span>
        </div>
        <div className="qf-viz__buttons">
          <button onClick={previous} aria-label="Previous" title="Previous">
            <Svg d={I.prev} size={16} fill />
          </button>
          <button onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'}>
            <Svg d={playing ? I.pause : I.play} size={16} fill />
          </button>
          <button onClick={next} aria-label="Next" title="Next">
            <Svg d={I.next} size={16} fill />
          </button>
        </div>
        <div className="qf-viz__modes">
          <button onClick={() => step(-1)} aria-label="Previous mode" title="Previous mode (←)">
            <Svg d={I.chevL} size={16} />
          </button>
          <span className="qf-viz__mode-name">{engine.name}</span>
          <button onClick={() => step(1)} aria-label="Next mode" title="Next mode (→)">
            <Svg d={I.chevR} size={16} />
          </button>
          <button
            className={auto ? 'is-on' : ''}
            aria-pressed={auto}
            onClick={() => {
              setAuto(!auto)
              persist(mode, !auto)
            }}
            title={`Change mode every ${AUTO_SECONDS}s (A)`}
          >
            <Svg d={I.auto} size={15} />
          </button>
          <button
            className={showLyrics ? 'is-on' : ''}
            aria-pressed={showLyrics}
            onClick={() => {
              setShowLyrics(!showLyrics)
              persist(mode, auto, !showLyrics)
            }}
            title="Show lyrics (L)"
          >
            <Svg d={I.mic} size={15} />
          </button>
          <button onClick={fullscreen} aria-label="Full screen" title="Full screen (F, double-click)">
            <Svg d={I.fullscreen} size={15} />
          </button>
        </div>
      </div>
    </div>
  )
}
