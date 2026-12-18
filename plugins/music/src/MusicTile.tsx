import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { JsonValue, PluginContext, TileProps } from '@quadflow/plugin-api'
import type { Palette } from './colors'
import { I, Svg } from './icons'
import { ESTIMATE_LEAD, activeLine, applySync, estimateTimes, parseLyrics } from './lyrics'
import {
  clearCache,
  cycleRepeat,
  loadLibrary,
  next,
  play,
  previous,
  seek,
  gainOf,
  setLyricOffset,
  setSort,
  setSunoToken,
  signInWithSuno,
  syncSunoLyrics,
  importFromSuno,
  addSunoFile,
  removeSunoSong,
  setVizMode,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
  usePlayer,
} from './player'
import { formatDate, formatTime, homeRelative, type SortMode, type Track } from './sources'
import { Visualizer, type AmbientStyle } from './Visualizer'
import { EngineCanvas } from './EngineCanvas'
import { tileVisible } from './nowPlaying'
import { ENGINES, engineById } from './viz/engines'

type Tab = 'lyrics' | 'queue' | 'library'

export function useSetting<T extends JsonValue>(ctx: PluginContext, key: string, fallback: T): T {
  const [v, setV] = useState<T>(() => ctx.settings.get<T>(key) ?? fallback)
  useEffect(() => ctx.settings.onDidChange((k, val) => k === key && setV((val ?? fallback) as T)), [ctx, key, fallback])
  return v
}

/** CSS variables of a palette, for the root of a view. */
export function paletteVars(p: Palette): CSSProperties {
  return { ['--mu-accent' as string]: p.accent, ['--mu-accent2' as string]: p.accent2, ['--mu-base' as string]: p.base }
}

/** Open a song's page on suno.com in the browser. */
export function openOnSuno(ctx: PluginContext, sunoId: string) {
  void ctx.shell.openExternal(`https://suno.com/song/${sunoId}`).catch((e) => ctx.log.warn('open on Suno failed:', e))
}

/** Cover art: the current track's same-origin blob when available, else the remote URL, else a placeholder. */
export function Cover({ track, size, className }: { track: Track | null; size?: number; className?: string }) {
  const current = usePlayer((s) => s.current)
  const blob = usePlayer((s) => s.cover)
  const src = track && track.key === current && blob ? blob : track?.coverUrl ?? null
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return (
    <div className={`qf-music__cover ${className ?? ''}`} style={size ? { width: size, height: size } : undefined}>
      {src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} draggable={false} /> : <Svg d={I.note} size={size ? Math.round(size * 0.4) : 48} />}
    </div>
  )
}

/** Layout by tile width: one column, two (player | lyrics), or three (player | lyrics | up next). */
type Layout = 'narrow' | 'wide' | 'xwide'
const WIDE_AT = 680
const XWIDE_AT = 940

function useLayout(ref: RefObject<HTMLElement | null>): Layout {
  const [layout, setLayout] = useState<Layout>('narrow')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = e.contentRect.width
      setLayout(w >= XWIDE_AT ? 'xwide' : w >= WIDE_AT ? 'wide' : 'narrow')
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return layout
}

/** Scroll `child` to the middle of `box` without moving any outer container (unlike scrollIntoView). */
export function centerIn(box: HTMLElement | null, child: HTMLElement | null, smooth = true) {
  if (!box || !child) return
  const top = child.offsetTop - box.clientHeight / 2 + child.offsetHeight / 2
  box.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' })
}

export default function MusicTile({ ctx, instance, visible, setState, setTitle }: TileProps) {
  const track = usePlayer((s) => s.tracks.find((t) => t.key === s.current) ?? null)
  const count = usePlayer((s) => s.tracks.length)
  const libraryLoading = usePlayer((s) => s.libraryLoading)
  const error = usePlayer((s) => s.error)
  const palette = usePlayer((s) => s.palette)
  const cover = usePlayer((s) => s.cover)
  const playing = usePlayer((s) => s.playing)
  const saved = (instance.state ?? {}) as { tab?: Tab; heroLyrics?: boolean }
  const [tab, setTab] = useState<'lyrics' | 'queue'>(saved.tab === 'queue' ? 'queue' : 'lyrics')
  const [libraryOpen, setLibraryOpen] = useState(saved.tab === 'library')
  const ambient = useSetting<string>(ctx, 'ambient', 'bars')
  const banner = useSetting<boolean>(ctx, 'banner', true)
  const rootRef = useRef<HTMLDivElement>(null)
  const layout = useLayout(rootRef)
  const heroMode = engineById(usePlayer((s) => s.vizMode)).id
  const [heroLyrics, setHeroLyrics] = useState(saved.heroLyrics ?? false)
  const save = (patch: Partial<{ tab: Tab; heroLyrics: boolean }>) => setState({ tab, heroLyrics, ...patch })

  useEffect(() => setTitle(track ? `♪ ${track.title}` : 'Music'), [track, setTitle])
  // the now-playing notice stays quiet while a player is on screen
  useEffect(() => {
    if (!visible) return
    tileVisible(true)
    return () => tileVisible(false)
  }, [visible])
  const pickTab = (t: 'lyrics' | 'queue') => {
    setTab(t)
    save({ tab: t })
  }
  const stepHero = (d: 1 | -1) => {
    const i = ENGINES.findIndex((e) => e.id === heroMode)
    setVizMode(ENGINES[(i + d + ENGINES.length) % ENGINES.length].id)
  }
  const openVisualizer = () => void ctx.ui.openTile('visualizer').catch((e) => ctx.log.warn('open visualizer failed:', e))
  // Wide without the visualizer: the lyrics go under the controls and the panel is Up next.
  const stacked = !banner && layout !== 'narrow'
  // in three columns Up next has its own column, so the panel shows the lyrics
  const panelTab = stacked ? 'queue' : layout === 'xwide' ? 'lyrics' : tab

  return (
    <div
      ref={rootRef}
      className={`qf-music qf-music--${layout}${playing ? ' is-playing' : ''}${banner ? ' has-banner' : ''}${stacked ? ' is-stacked' : ''}`}
      style={paletteVars(palette)}
      data-testid="music-tile"
      data-layout={layout}
    >
      <div className="qf-music__backdrop" aria-hidden="true">
        {cover && <img key={cover} src={cover} alt="" />}
      </div>
      <div className="qf-music__body">
        {banner && (
          <section className="qf-music__hero" aria-label="Visualizer">
            <div className="qf-music__hero-click" onClick={() => stepHero(1)} title="Click for the next mode">
              <EngineCanvas mode={heroMode} visible={visible} lyrics={heroLyrics} className="qf-music__hero-canvas" />
            </div>
            <div className="qf-music__hero-bar">
              <button onClick={() => stepHero(-1)} aria-label="Previous mode" title="Previous mode">
                <Svg d={I.chevL} size={14} />
              </button>
              <span>{engineById(heroMode).name}</span>
              <button onClick={() => stepHero(1)} aria-label="Next mode" title="Next mode">
                <Svg d={I.chevR} size={14} />
              </button>
              <button
                className={heroLyrics ? 'is-on' : ''}
                aria-pressed={heroLyrics}
                onClick={() => {
                  setHeroLyrics(!heroLyrics)
                  save({ heroLyrics: !heroLyrics })
                }}
                title="Show lyrics on the visualizer"
              >
                <Svg d={I.mic} size={13} />
              </button>
              <button onClick={openVisualizer} aria-label="Open the full visualizer" title="Open the full visualizer">
                <Svg d={I.expand} size={13} />
              </button>
            </div>
          </section>
        )}

        <section className="qf-music__stage">
          <div className="qf-music__art-box">
            <Cover track={track} className="qf-music__art" />
          </div>
          <div className="qf-music__meta">
            <div className="qf-music__title" title={track?.title}>
              {track?.title ?? (libraryLoading ? 'Loading your music…' : 'Pick a song')}
            </div>
            <div className="qf-music__artist">
              {track ? (
                <>
                  <span>{track.artist}</span>
                  {track.genre && <span className="qf-music__chip">{track.genre}</span>}
                  {track.sunoId && (
                    <button className="qf-music__chip qf-music__chip--link" title="Open this song on Suno" onClick={() => openOnSuno(ctx, track.sunoId!)}>
                      Suno <Svg d={I.external} size={10} />
                    </button>
                  )}
                </>
              ) : (
                <span>{count} songs ready</span>
              )}
            </div>
          </div>
          <div className="qf-music__deck">
            <SeekBar style={ambient === 'wave' ? 'wave' : ambient === 'off' ? null : 'bars'} visible={visible} />
            <Controls />
            <div className="qf-music__utility">
              <button
                className={`qf-music__pill${banner ? ' is-on' : ''}`}
                aria-pressed={banner}
                title={banner ? 'Hide the visualizer at the top' : 'Show the visualizer at the top'}
                onClick={() => void ctx.settings.set('banner', !banner)}
              >
                <Svg d={I.viz} size={13} /> Visualizer
              </button>
              <Volume />
            </div>
          </div>
          {error && (
            <div className="qf-music__error" role="alert">
              {error}
            </div>
          )}
          {stacked && (
            <div className="qf-music__stage-lyrics">
              <LyricsView track={track} visible={visible} />
            </div>
          )}
        </section>

        <section className="qf-music__side">
          <div className="qf-music__side-head">
            {stacked ? (
              <span className="qf-music__side-title">
                Up next <span className="qf-music__side-count">· {count} songs</span>
              </span>
            ) : layout === 'xwide' ? (
              <span className="qf-music__side-title">Lyrics</span>
            ) : (
              <div className="qf-music__seg qf-music__seg--tabs" role="tablist">
                {(['lyrics', 'queue'] as const).map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => pickTab(t)}>
                    {t === 'lyrics' ? 'Lyrics' : 'Up next'}
                  </button>
                ))}
              </div>
            )}
            <button
              className={`qf-music__btn qf-music__btn--sm${libraryOpen ? ' is-on' : ''}`}
              aria-label="Library and settings"
              aria-pressed={libraryOpen}
              title="Library and settings"
              onClick={() => setLibraryOpen(!libraryOpen)}
            >
              <Svg d={I.gear} size={15} />
            </button>
          </div>
          <div className="qf-music__panel">
            {panelTab === 'lyrics' ? <LyricsView track={track} visible={visible && !libraryOpen} /> : <QueueView />}
          </div>
          <div className={`qf-music__sheet${libraryOpen ? ' is-open' : ''}`} aria-hidden={!libraryOpen} onKeyDown={(e) => e.key === 'Escape' && setLibraryOpen(false)}>
            <div className="qf-music__sheet-head">
              <b>Library</b>
              <button className="qf-music__btn qf-music__btn--sm" aria-label="Close" title="Close (Esc)" onClick={() => setLibraryOpen(false)}>
                <Svg d={I.close} size={15} />
              </button>
            </div>
            {libraryOpen && <LibraryView ctx={ctx} />}
          </div>
        </section>

        {layout === 'xwide' && !stacked && (
          <section className="qf-music__side qf-music__side--queue">
            <div className="qf-music__side-head">
              <span className="qf-music__side-title">Up next</span>
              <span className="qf-music__side-count">{count} songs</span>
            </div>
            <div className="qf-music__panel">
              <QueueView />
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

/** A draggable bar (seek, volume): fill, thumb, hover preview. */
function Slider({
  value,
  max,
  onCommit,
  onPreview,
  label,
  className,
  format,
}: {
  value: number
  max: number
  onCommit: (v: number) => void
  onPreview?: (v: number | null) => void
  label: string
  className?: string
  format?: (v: number) => string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const at = useCallback(
    (clientX: number) => {
      const r = ref.current!.getBoundingClientRect()
      return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * max
    },
    [max],
  )
  const shown = drag ?? value
  const pct = max > 0 ? (shown / max) * 100 : 0
  return (
    <div
      ref={ref}
      className={`qf-music__slider ${className ?? ''}${drag !== null ? ' is-dragging' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(shown * 100) / 100}
      aria-valuetext={format?.(shown)}
      style={{ ['--pct' as string]: `${pct}%` }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        const v = at(e.clientX)
        setDrag(v)
        onPreview?.(v)
      }}
      onPointerMove={(e) => {
        const v = at(e.clientX)
        setHover(v)
        if (drag !== null) {
          setDrag(v)
          onPreview?.(v)
        }
      }}
      onPointerUp={(e) => {
        if (drag !== null) onCommit(at(e.clientX))
        setDrag(null)
        onPreview?.(null)
      }}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        const step = max / 50
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onCommit(Math.min(max, value + step))
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onCommit(Math.max(0, value - step))
        else return
        e.preventDefault()
      }}
    >
      <div className="qf-music__slider-track">
        <div className="qf-music__slider-fill" />
        <div className="qf-music__slider-thumb" />
      </div>
      {format && hover !== null && drag === null && (
        <div className="qf-music__slider-tip" style={{ left: `${(hover / (max || 1)) * 100}%` }}>
          {format(hover)}
        </div>
      )}
    </div>
  )
}

/** Seek bar: the live spectrum (or waveform) is the bar; the played part is in color. */
function SeekBar({ style, visible }: { style: AmbientStyle | null; visible: boolean }) {
  const time = usePlayer((s) => s.time)
  const duration = usePlayer((s) => s.duration)
  const loading = usePlayer((s) => s.loading)
  const [preview, setPreview] = useState<number | null>(null)
  return (
    <div className={`qf-music__progress${style ? ' has-viz' : ''}`}>
      {style && <Visualizer className="qf-music__seekviz" style={style} active={visible} progress={preview} />}
      <Slider value={time} max={duration || 1} onCommit={seek} onPreview={setPreview} label="Seek" format={formatTime} className="qf-music__seek" />
      <div className="qf-music__times">
        <span>{loading ? 'Loading…' : formatTime(preview ?? time)}</span>
        <span>-{formatTime(Math.max(0, duration - (preview ?? time)))}</span>
      </div>
    </div>
  )
}

function Controls() {
  const playing = usePlayer((s) => s.playing)
  const shuffle = usePlayer((s) => s.shuffle)
  const repeat = usePlayer((s) => s.repeat)
  const loading = usePlayer((s) => s.loading)
  return (
    <div className="qf-music__transport">
      <button className={`qf-music__btn${shuffle ? ' is-on' : ''}`} aria-label="Shuffle" title="Shuffle" aria-pressed={shuffle} onClick={toggleShuffle}>
        <Svg d={I.shuffle} size={17} />
      </button>
      <button className="qf-music__btn qf-music__btn--skip" aria-label="Previous" title="Previous" onClick={previous}>
        <Svg d={I.prev} size={20} fill />
      </button>
      <button className="qf-music__btn qf-music__btn--main" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={togglePlay} data-testid="music-play">
        {loading ? <span className="qf-music__spin" /> : <Svg d={playing ? I.pause : I.play} size={24} fill />}
      </button>
      <button className="qf-music__btn qf-music__btn--skip" aria-label="Next" title="Next" onClick={next}>
        <Svg d={I.next} size={20} fill />
      </button>
      <button
        className={`qf-music__btn${repeat !== 'off' ? ' is-on' : ''}`}
        aria-label={`Repeat: ${repeat}`}
        title={repeat === 'one' ? 'Repeat this song' : repeat === 'all' ? 'Repeat all' : 'Repeat off'}
        onClick={cycleRepeat}
      >
        <Svg d={I.repeat} size={17} />
        {repeat === 'one' && <span className="qf-music__one">1</span>}
      </button>
    </div>
  )
}

function Volume() {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  return (
    <div className="qf-music__volume">
      <button className="qf-music__btn qf-music__btn--sm" aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
        <Svg d={muted || volume === 0 ? I.mute : I.volume} size={16} />
      </button>
      <Slider
        value={muted ? 0 : volume}
        max={1}
        onCommit={setVolume}
        onPreview={(v) => v !== null && setVolume(v)}
        label="Volume"
        className="qf-music__vol"
        format={(v) => `${(gainOf(v) * 100).toFixed(gainOf(v) < 0.1 ? 1 : 0)}%`}
      />
    </div>
  )
}

function LyricsView({ track, visible }: { track: Track | null; visible: boolean }) {
  const localLyrics = usePlayer((s) => s.localLyrics)
  const duration = usePlayer((s) => s.duration)
  const time = usePlayer((s) => s.time)
  const offset = usePlayer((s) => (track ? s.lyricOffsets[track.key] ?? 0 : 0))
  const raw = track ? localLyrics[track.key] ?? track.lyrics : null
  const sync = usePlayer((s) => (track ? s.synced[track.key] : undefined))
  const lyrics = useMemo(() => {
    const parsed = parseLyrics(raw)
    return applySync(parsed, sync) ?? estimateTimes(parsed, duration)
  }, [raw, duration, sync])
  const fromSuno = !!sync && lyrics.timed
  const lead = lyrics.timed ? 0 : ESTIMATE_LEAD
  const clock = time + offset + lead
  const active = activeLine(lyrics, clock)
  const [follow, setFollow] = useState(true)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!follow || !visible || active < 0) return
    centerIn(box.current, box.current?.querySelector<HTMLElement>(`[data-line="${active}"]`) ?? null)
  }, [active, follow, visible])

  if (!track) return <div className="qf-music__empty">Pick a song in Up next.</div>
  if (lyrics.lines.length === 0) return <div className="qf-music__empty">No lyrics for this song.</div>

  /** Untimed: "this line is being sung now" re-anchors the clock. Timed: jump there. */
  const onLine = (lineTime: number) => {
    if (lyrics.timed) seek(lineTime - offset)
    else setLyricOffset(track.key, lineTime - time - lead)
  }
  return (
    <div className="qf-music__lyrics-wrap">
      <div className="qf-music__lyrics" ref={box} data-testid="music-lyrics" onWheel={() => setFollow(false)}>
        {lyrics.lines.map((l, i) =>
          l.header ? (
            <div key={i} className="qf-music__section">
              {l.text}
            </div>
          ) : !l.text ? (
            <div key={i} className="qf-music__gap" />
          ) : (
            <div
              key={i}
              data-line={i}
              className={`qf-music__line${i === active ? ' is-active' : ''}${l.time !== null && l.time < clock && i !== active ? ' is-past' : ''}`}
              onClick={() => l.time !== null && onLine(l.time)}
            >
              {i === active && l.words ? (
                l.text.split(/\s+/).filter(Boolean).map((w, k) => (
                  <span key={k} className={l.words![k] !== undefined && l.words![k] <= clock ? 'is-sung' : 'is-todo'}>
                    {w}{' '}
                  </span>
                ))
              ) : (
                l.text
              )}
            </div>
          ),
        )}
      </div>
      <div className="qf-music__lyrics-bar">
        <span className="qf-music__lyrics-hint">
          {fromSuno ? 'Synced from Suno · click a line to jump' : lyrics.timed ? 'Synced · click a line to jump' : 'Estimated timing · click a line as it’s sung to sync'}
        </span>
        <span className="qf-music__nudge">
          <button title="Lyrics earlier" aria-label="Lyrics earlier" onClick={() => setLyricOffset(track.key, offset + 0.5)}>
            −
          </button>
          <span className={offset ? 'is-set' : ''} title="Lyrics offset">
            {offset > 0 ? '+' : ''}
            {offset.toFixed(1)}s
          </span>
          <button title="Lyrics later" aria-label="Lyrics later" onClick={() => setLyricOffset(track.key, offset - 0.5)}>
            +
          </button>
          {offset !== 0 && (
            <button title="Reset timing" aria-label="Reset timing" onClick={() => setLyricOffset(track.key, 0)}>
              ↺
            </button>
          )}
          <button className={follow ? 'is-set' : ''} aria-pressed={follow} title="Scroll with the song" onClick={() => setFollow(!follow)}>
            Follow
          </button>
        </span>
      </div>
    </div>
  )
}

function Eq() {
  return (
    <span className="qf-music__eq" aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  )
}

function QueueView() {
  const tracks = usePlayer((s) => s.tracks)
  const queue = usePlayer((s) => s.queue)
  const current = usePlayer((s) => s.current)
  const playing = usePlayer((s) => s.playing)
  const libraryLoading = usePlayer((s) => s.libraryLoading)
  const durations = usePlayer((s) => s.durations)
  const sort = usePlayer((s) => s.sort)
  const shuffle = usePlayer((s) => s.shuffle)
  const byKey = useMemo(() => new Map(tracks.map((t) => [t.key, t])), [tracks])
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    centerIn(list.current, list.current?.querySelector<HTMLElement>('.is-current') ?? null, false)
  }, [current])
  if (tracks.length === 0) {
    return <div className="qf-music__empty">{libraryLoading ? 'Loading songs…' : 'No songs yet. Check the Library tab.'}</div>
  }
  return (
    <div className="qf-music__queue-wrap">
      <div className="qf-music__queue-bar">
        <span>{shuffle ? 'Shuffled' : `${tracks.length} songs`}</span>
        <label>
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)} aria-label="Sort Up next" disabled={shuffle} title={shuffle ? 'Turn shuffle off to sort' : 'Sort Up next'}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
            <option value="added">Order added</option>
          </select>
        </label>
      </div>
    <ol className="qf-music__queue" data-testid="music-queue" ref={list}>
      {queue.map((k, n) => {
        const t = byKey.get(k)
        if (!t) return null
        const isCur = k === current
        return (
          <li key={k} className={isCur ? 'is-current' : ''}>
            <button onClick={() => (isCur ? togglePlay() : void play(k))} title={isCur ? (playing ? 'Pause' : 'Play') : `Play ${t.title}`}>
              <span className="qf-music__qnum">
                {isCur && playing ? <Eq /> : <span className="qf-music__qn">{n + 1}</span>}
                <span className="qf-music__qplay">
                  <Svg d={isCur && playing ? I.pause : I.play} size={13} fill />
                </span>
              </span>
              <Cover track={t} size={40} />
              <span className="qf-music__qtext">
                <span className="qf-music__qtitle">{t.title}</span>
                <span className="qf-music__qsub">{[t.artist, t.genre, formatDate(t.createdAt)].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="qf-music__qtime">{formatTime(t.durationSeconds ?? durations[t.key])}</span>
            </button>
          </li>
        )
      })}
    </ol>
    </div>
  )
}

function SunoCards({ ctx }: { ctx: PluginContext }) {
  const tracks = usePlayer((s) => s.tracks)
  const synced = usePlayer((s) => s.synced)
  const signedIn = usePlayer((s) => s.sunoSignedIn)
  const expiresAt = usePlayer((s) => s.sunoExpiresAt)
  const queued = usePlayer((s) => s.sunoQueue.length)
  const taskState = usePlayer((s) => s.sunoTask)
  const [link, setLink] = useState('')
  const [token, setToken] = useState('')
  const [help, setHelp] = useState(false)
  const added = tracks.filter((t) => t.source === 'suno')
  const withSuno = tracks.filter((t) => t.sunoId && t.lyrics)
  const syncedCount = withSuno.filter((t) => synced[t.key]).length
  const add = () => {
    if (!link.trim()) return
    void importFromSuno(link)
    setLink('')
  }
  return (
    <>
      <div className="qf-music__card">
        <div className="qf-music__card-head">
          <span className="qf-music__src-icon qf-music__src-icon--suno">S</span>
          <span className="qf-music__grow">
            <b>Add from Suno</b>
            {queued > 0 && <span className="qf-music__tag"> {queued} waiting</span>}
            <small>Paste one or more song links. Signed in, each downloads from your Suno account (unlocked songs); otherwise use “Add file…” with your download.</small>
          </span>
        </div>
        <form
          className="qf-music__card-row qf-music__field"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <textarea
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                add()
              }
            }}
            placeholder={'https://suno.com/s/…  (or several links, one per line)'}
            aria-label="Suno links or ids"
            spellCheck={false}
            rows={link.includes('\n') ? 4 : 1}
          />
          <button className="qf-music__small qf-music__small--accent" type="submit" disabled={!link.trim() || taskState.busy}>
            Add
          </button>
        </form>
        {added.length > 0 && (
          <ul className="qf-music__mini-list">
            {added.map((t) => (
              <li key={t.key}>
                <Cover track={t} size={26} />
                <span className="qf-music__grow">{t.title}</span>
                {synced[t.key] && <span className="qf-music__tag">synced</span>}
                <button className="qf-music__btn qf-music__btn--sm" aria-label={`Open ${t.title} on Suno`} title="Open on Suno" onClick={() => openOnSuno(ctx, t.id)}>
                  <Svg d={I.external} size={13} />
                </button>
                {!t.path && (
                  <button className="qf-music__small qf-music__small--accent" title="Pick the file you downloaded from Suno" onClick={() => void addSunoFile(t.id)}>
                    Add file…
                  </button>
                )}
                <button className="qf-music__btn qf-music__btn--sm" aria-label={`Remove ${t.title}`} title="Remove" onClick={() => void removeSunoSong(t.id)}>
                  <Svg d={I.close} size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="qf-music__card">
        <div className="qf-music__card-head">
          <span className="qf-music__src-icon qf-music__src-icon--suno">
            <Svg d={I.mic} size={14} />
          </span>
          <span className="qf-music__grow">
            <b>Lyrics timing from Suno</b>
            <small>
              {syncedCount} of {withSuno.length} songs synced
              {signedIn ? ` · signed in${expiresAt ? ` for ${Math.max(1, Math.round((expiresAt - Date.now()) / 60000))} min` : ''}` : ''}
            </small>
          </span>
          {signedIn ? (
            <>
              <button className="qf-music__small qf-music__small--accent" disabled={taskState.busy} onClick={() => void syncSunoLyrics(null, false)}>
                Sync lyrics
              </button>
              <button className="qf-music__small" onClick={() => setSunoToken(null)}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
        {!signedIn && (
          <div className="qf-music__card-row">
            <span className="qf-music__grow qf-music__muted">Sign in once to get exact lyric timing.</span>
            <button className="qf-music__small qf-music__small--accent" disabled={taskState.busy} onClick={() => void signInWithSuno()}>
              Sign in to Suno
            </button>
          </div>
        )}
        {!signedIn && (
          <details className="qf-music__paste" open={help} onToggle={(e) => setHelp((e.target as HTMLDetailsElement).open)}>
            <summary>Or paste a token</summary>
            <form
              className="qf-music__card-row qf-music__field"
              onSubmit={(e) => {
                e.preventDefault()
                setSunoToken(token)
                setToken('')
              }}
            >
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Suno token" aria-label="Suno token" autoComplete="off" />
              <button className="qf-music__small qf-music__small--accent" type="submit" disabled={!token.trim()}>
                Use
              </button>
            </form>
            <ol className="qf-music__help">
              <li>Open suno.com in your browser and sign in.</li>
              <li>Press F12, open the Network tab, and reload the page.</li>
              <li>Click any request to studio-api-prod.suno.com and find the Authorization request header.</li>
              <li>Copy what comes after “Bearer ” and paste it here.</li>
            </ol>
          </details>
        )}
        {withSuno.length > 0 && (
          <details className="qf-music__paste">
            <summary>
              Songs on Suno ({syncedCount} of {withSuno.length} synced)
            </summary>
            <ul className="qf-music__mini-list">
              {withSuno.map((t) => (
                <li key={t.key}>
                  <Cover track={t} size={26} />
                  <span className="qf-music__grow">{t.title}</span>
                  <span className={`qf-music__tag${synced[t.key] ? '' : ' qf-music__tag--off'}`}>{synced[t.key] ? 'synced' : 'not synced'}</span>
                  <button className="qf-music__btn qf-music__btn--sm" aria-label={`Open ${t.title} on Suno`} title="Open on Suno" onClick={() => openOnSuno(ctx, t.sunoId!)}>
                    <Svg d={I.external} size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="qf-music__card-note">
          Suno's sign-in lasts a few minutes; signing in again is one click (the Suno window remembers you). It passes your session through the clipboard once and clears it. Downloads and timings are kept for good.
        </div>
      </div>
      {taskState.message && (
        <div className={`qf-music__status${taskState.error ? ' is-error' : ''}`} role="status">
          {taskState.busy && <span className="qf-music__spin qf-music__spin--sm" />} {taskState.message}
        </div>
      )}
    </>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} className={`qf-music__switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}>
      <i />
    </button>
  )
}

function LibraryView({ ctx }: { ctx: PluginContext }) {
  const quadslab = useSetting<boolean>(ctx, 'quadslabEnabled', false)
  const folder = useSetting<string>(ctx, 'localFolder', '')
  const cache = useSetting<boolean>(ctx, 'cacheAudio', true)
  const ambient = useSetting<string>(ctx, 'ambient', 'bars')
  const banner = useSetting<boolean>(ctx, 'banner', true)
  const notice = useSetting<string>(ctx, 'songNotice', 'card')
  const noticeWhen = useSetting<string>(ctx, 'songNoticeWhen', 'hidden')
  const tracks = usePlayer((s) => s.tracks)
  const libraryLoading = usePlayer((s) => s.libraryLoading)
  const [note, setNote] = useState<string | null>(null)
  const count = (src: Track['source']) => tracks.filter((t) => t.source === src).length

  const pickFolder = async () => {
    const picked = await ctx.ui.pickFile({ directory: true })
    if (!picked?.[0]) return
    const rel = homeRelative(picked[0])
    if (rel === null) {
      setNote('Pick a folder inside your home folder, like Music or Downloads.')
      return
    }
    setNote(null)
    await ctx.settings.set('localFolder', rel)
  }

  return (
    <div className="qf-music__library">
      <div className="qf-music__card">
        <div className="qf-music__card-head">
          <span className="qf-music__src-icon">Q</span>
          <span className="qf-music__grow">
            <b>quadslab.io</b>
            <small>{quadslab ? `${count('quadslab')} songs` : 'Off'}</small>
          </span>
          <Toggle checked={quadslab} onChange={(v) => void ctx.settings.set('quadslabEnabled', v)} label="quadslab.io songs" />
        </div>
        <div className="qf-music__card-row">
          <span className="qf-music__grow">
            Keep downloaded songs
            <small>Start instantly and play offline</small>
          </span>
          <Toggle checked={cache} onChange={(v) => void ctx.settings.set('cacheAudio', v)} label="Keep downloaded songs" />
        </div>
      </div>

      <SunoCards ctx={ctx} />

      <div className="qf-music__card">
        <div className="qf-music__card-head">
          <span className="qf-music__src-icon">
            <Svg d={I.folder} size={15} />
          </span>
          <span className="qf-music__grow">
            <b>Local folder</b>
            <small>{folder ? `~/${folder} · ${count('local')} songs` : 'Songs you downloaded from Suno, or anything else'}</small>
          </span>
          <button className="qf-music__small" onClick={() => void pickFolder()}>
            {folder ? 'Change…' : 'Choose…'}
          </button>
          {folder && (
            <button className="qf-music__small" onClick={() => void ctx.settings.set('localFolder', '')}>
              Remove
            </button>
          )}
        </div>
        <div className="qf-music__card-note">Lyrics: a .lrc (synced) or .txt file next to the song, with the same name.</div>
      </div>

      <div className="qf-music__card">
        <div className="qf-music__card-row">
          <span className="qf-music__grow">
            Visualizer at the top
            <small>The same visualizer as the Visualizer tile</small>
          </span>
          <Toggle checked={banner} onChange={(v) => void ctx.settings.set('banner', v)} label="Visualizer at the top" />
        </div>
        <div className="qf-music__card-row">
          <span className="qf-music__grow">Seek bar<small>Live bars or a waveform you can seek on</small></span>
          <div className="qf-music__seg" role="radiogroup" aria-label="Seek bar">
            {(['bars', 'wave', 'off'] as const).map((v) => (
              <button key={v} role="radio" aria-checked={ambient === v} className={ambient === v ? 'is-on' : ''} onClick={() => void ctx.settings.set('ambient', v)}>
                {v === 'bars' ? 'Bars' : v === 'wave' ? 'Wave' : 'Off'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="qf-music__card">
        <div className="qf-music__card-row">
          <span className="qf-music__grow">
            When the song changes
            <small>A now-playing card with the cover, or QuadFlow’s toast</small>
          </span>
          <div className="qf-music__seg" role="radiogroup" aria-label="When the song changes">
            {(['card', 'toast', 'off'] as const).map((v) => (
              <button key={v} role="radio" aria-checked={notice === v} className={notice === v ? 'is-on' : ''} onClick={() => void ctx.settings.set('songNotice', v)}>
                {v === 'card' ? 'Card' : v === 'toast' ? 'Toast' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        {notice !== 'off' && (
          <div className="qf-music__card-row">
            <span className="qf-music__grow">Also while the player is on screen</span>
            <Toggle checked={noticeWhen === 'always'} onChange={(v) => void ctx.settings.set('songNoticeWhen', v ? 'always' : 'hidden')} label="Also while the player is on screen" />
          </div>
        )}
      </div>

      <div className="qf-music__actions">
        <button className="qf-music__small" disabled={libraryLoading} onClick={() => void loadLibrary()}>
          <Svg d={I.refresh} size={13} /> {libraryLoading ? 'Loading…' : 'Reload songs'}
        </button>
        <button className="qf-music__small" onClick={async () => setNote(`Removed ${await clearCache()} downloaded files.`)}>
          Clear downloads
        </button>
      </div>
      {note && <div className="qf-music__card-note">{note}</div>}
    </div>
  )
}
