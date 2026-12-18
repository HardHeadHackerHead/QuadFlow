/**
 * The one player of the plugin: a module-level <audio> element and Web Audio analyser, plus a
 * zustand store the tile and the mini widget read. It lives as long as the plugin is active, so
 * music keeps playing with no tile open (trusted plugins share the host document).
 *
 * The app's CSP only plays `blob:`/`data:` media, so tracks are downloaded through `ctx.http`
 * (quadslab.io) or read through `ctx.fs` (local folder) and played from a blob URL. quadslab.io
 * tracks are kept in plugin data (`cache/<id>.<ext>`) when `cacheAudio` is on.
 */
import { create } from 'zustand'
import type { JsonValue, PluginContext } from '@quadflow/plugin-api'
import { DEFAULT_PALETTE, pickPalette, type Palette } from './colors'
import {
  FEED_MAX_AGE_MS,
  QUADSLAB_FEED,
  localTracks,
  parseQuadslabFeed,
  parseSunoInput,
  parseSunoPage,
  sunoCoverUrl,
  sunoTrack,
  sortTracks,
  type SortMode,
  type SunoSong,
  type Track,
} from './sources'
import { alignLines, matchedShare, type AlignedWord, type LineSync } from './sunoAlign'
import { parseLyrics } from './lyrics'

export type RepeatMode = 'off' | 'all' | 'one'

export interface PlayerState {
  tracks: Track[]
  /** Play order (track keys). */
  queue: string[]
  current: string | null
  playing: boolean
  /** Fetching the audio of the current track. */
  loading: boolean
  time: number
  duration: number
  /** Volume slider position, 0…1 (the loudness is its cube: see `gainOf`). */
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: RepeatMode
  libraryLoading: boolean
  error: string | null
  /** Lyrics read from local `.lrc`/`.txt` files, by track key. */
  localLyrics: Record<string, string>
  /** Blob URL of the current track's cover (same-origin, so its colors can be read). */
  cover: string | null
  /** Colors of the current cover. */
  palette: Palette
  /** Seconds added to the lyric clock, per track (set by clicking a line or nudging). */
  lyricOffsets: Record<string, number>
  /** The visualizer mode, shared by the Visualizer tile and the player's banner. */
  vizMode: string
  /** Suno word timings matched to the lyric lines, by track key (kept for good). */
  synced: Record<string, LineSync>
  /** A Suno sign-in token is set for this session (the token itself is never in the store). */
  sunoSignedIn: boolean
  /** When the Suno token runs out (ms since the epoch), when known. */
  sunoExpiresAt: number | null
  /** Song lengths measured from the audio (seconds, by track key), for songs whose source has none. */
  durations: Record<string, number>
  /** Suno links waiting to be added (from the inbox), imported once signed in. */
  sunoQueue: string[]
  /** Up next order (when not shuffled). */
  sort: SortMode
  /** Progress of an import or a lyrics sync, for the Library. */
  sunoTask: { busy: boolean; message: string | null; error: boolean }
}

export const usePlayer = create<PlayerState>(() => ({
  tracks: [],
  queue: [],
  current: null,
  playing: false,
  loading: false,
  time: 0,
  duration: 0,
  volume: 0.8,
  muted: false,
  shuffle: false,
  repeat: 'all',
  libraryLoading: false,
  error: null,
  localLyrics: {},
  cover: null,
  palette: DEFAULT_PALETTE,
  lyricOffsets: {},
  vizMode: 'spectrum',
  synced: {},
  sunoSignedIn: false,
  sunoExpiresAt: null,
  durations: {},
  sunoQueue: [],
  sort: 'added',
  sunoTask: { busy: false, message: null, error: false },
}))

let ctx: PluginContext | null = null
let audio: HTMLAudioElement | null = null
let audioCtx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let feedLoadedAt = 0
let loadToken = 0
const disposers: (() => void)[] = []
/** Blob URLs of recently played / prefetched tracks (small LRU). */
const blobs = new Map<string, string>()
const BLOB_KEEP = 4

const set = usePlayer.setState
const get = usePlayer.getState

export function currentTrack(): Track | null {
  const s = get()
  return s.tracks.find((t) => t.key === s.current) ?? null
}

/**
 * Loudness for a volume slider position: a cubic curve, so the quiet end gets most of the
 * slider (half way is 12.5% loudness, a fifth of the way under 1%).
 */
export function gainOf(position: number): number {
  const p = Math.min(1, Math.max(0, position))
  return p * p * p
}

/** A song's length in seconds: from its source, else as measured from its audio; null when unknown. */
export function lengthOf(t: Track | null | undefined, durations = get().durations): number | null {
  if (!t) return null
  return t.durationSeconds ?? durations[t.key] ?? null
}

/** Remember a measured length (only for songs whose source does not give one). */
function learnDuration(key: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds < 1) return
  const t = get().tracks.find((x) => x.key === key)
  if (!t || t.durationSeconds) return
  const prev = get().durations[key]
  if (prev && Math.abs(prev - seconds) < 1) return
  const durations = { ...get().durations, [key]: Math.round(seconds) }
  set({ durations })
  void ctx?.storage.set('durations', durations)
}

/** The length of audio bytes, read by the browser's decoder (metadata only). */
function probeDuration(bytes: Uint8Array, mime: string): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
    const el = new Audio()
    el.preload = 'metadata'
    const done = (v: number | null) => {
      URL.revokeObjectURL(url)
      el.removeAttribute('src')
      resolve(v)
    }
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null)
    el.onerror = () => done(null)
    setTimeout(() => done(null), 10_000)
    el.src = url
  })
}

/** Measure songs saved in the plugin's data folder that have no length yet (in the background). */
async function fillLengths(): Promise<void> {
  const c = ctx
  if (!c || IS_REMOTE) return
  for (const t of get().tracks) {
    if (t.source !== 'suno' || !t.path || lengthOf(t) !== null) continue
    try {
      const d = await probeDuration(await c.fs.readBytes(t.path, 'pluginData'), t.mime)
      if (d) learnDuration(t.key, d)
    } catch { /* measured on first play instead */ }
  }
}

/** For the visual test harness (scripts in test/visual): drive the visualizers without audio. */
export function __setTestAnalyser(a: AnalyserNode | null): void {
  analyser = a
}

/** The analyser for visualizers, or null before the first play. */
export function getAnalyser(): AnalyserNode | null {
  return analyser
}

// ---------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------

export function bind(c: PluginContext): void {
  ctx = c
  if (IS_REMOTE) {
    bindRemote(c)
    return
  }
  bindLink()
  audio = new Audio()
  audio.preload = 'auto'
  const a = audio
  const on = (ev: string, fn: () => void) => {
    a.addEventListener(ev, fn)
    disposers.push(() => a.removeEventListener(ev, fn))
  }
  on('timeupdate', () => set({ time: a.currentTime }))
  on('durationchange', () => {
    set({ duration: Number.isFinite(a.duration) ? a.duration : 0 })
    const cur = get().current
    if (cur) learnDuration(cur, a.duration)
  })
  on('play', () => set({ playing: true }))
  on('pause', () => set({ playing: false }))
  on('ended', () => void onEnded())
  on('error', () => {
    if (a.src) set({ error: 'Could not play this track.', loading: false })
  })
  const settingsSub = c.settings.onDidChange((key) => {
    if (key === 'quadslabEnabled' || key === 'localFolder') void loadLibrary()
  })
  disposers.push(settingsSub)
  disposers.push(usePlayer.subscribe((s, prev) => {
    if (s.current !== prev.current) void loadCover(s.tracks.find((t) => t.key === s.current) ?? null)
    if (s.volume !== prev.volume || s.muted !== prev.muted) {
      a.volume = gainOf(s.volume)
      a.muted = s.muted
    }
    if (s.volume !== prev.volume || s.shuffle !== prev.shuffle || s.repeat !== prev.repeat || s.current !== prev.current || s.vizMode !== prev.vizMode || s.sort !== prev.sort) {
      void c.storage.set('prefs', { volumePos: s.volume, shuffle: s.shuffle, repeat: s.repeat, last: s.current, vizMode: s.vizMode, sort: s.sort })
    }
  }))
  setupMediaSession()
  void startInbox(c)
  void (async () => {
    const prefs = (await c.storage.get<{ volume?: number; shuffle?: boolean; repeat?: RepeatMode; last?: string | null; vizMode?: string; sort?: SortMode; volumePos?: number }>('prefs').catch(() => undefined)) ?? {}
    set({
      sort: prefs.sort ?? 'added',
      vizMode: typeof prefs.vizMode === 'string' ? prefs.vizMode : 'spectrum',
      // volumePos: the slider position; older prefs kept the loudness itself (volume)
      volume: typeof prefs.volumePos === 'number' ? prefs.volumePos : typeof prefs.volume === 'number' ? Math.cbrt(prefs.volume) : 0.9,
      shuffle: !!prefs.shuffle,
      repeat: prefs.repeat ?? 'all',
    })
    a.volume = gainOf(get().volume)
    const durations = await c.storage.get<Record<string, number>>('durations').catch(() => undefined)
    if (durations && typeof durations === 'object') set({ durations })
    const synced = await c.storage.get<Record<string, LineSync>>('synced').catch(() => undefined)
    if (synced && typeof synced === 'object') set({ synced })
    const offsets = await c.storage.get<Record<string, number>>('lyricOffsets').catch(() => undefined)
    if (offsets && typeof offsets === 'object') set({ lyricOffsets: offsets })
    await loadLibrary()
    if (prefs.last && get().tracks.some((t) => t.key === prefs.last)) {
      set({ current: prefs.last, duration: lengthOf(currentTrack()) ?? 0 })
      updateMetadata(currentTrack()!)
    }
  })()
}

export function unbind(): void {
  for (const d of disposers.splice(0)) d()
  chan?.close()
  chan = null
  audio?.pause()
  if (audio) audio.removeAttribute('src')
  for (const u of blobs.values()) URL.revokeObjectURL(u)
  if (coverUrl) URL.revokeObjectURL(coverUrl)
  coverUrl = null
  blobs.clear()
  sunoToken = null
  window.clearTimeout(expiryTimer)
  signIn?.stop()
  void audioCtx?.close()
  audioCtx = null
  analyser = null
  audio = null
  ctx = null
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = null
    for (const a of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'] as MediaSessionAction[]) {
      try { navigator.mediaSession.setActionHandler(a, null) } catch { /* unsupported */ }
    }
  }
}

// ---------------------------------------------------------------------------
// library
// ---------------------------------------------------------------------------

export async function loadLibrary(): Promise<void> {
  if (remote('loadLibrary', [])) return
  const c = ctx
  if (!c) return
  set({ libraryLoading: true, error: null })
  const errors: string[] = []
  let tracks: Track[] = []
  if (c.settings.get<boolean>('quadslabEnabled') === true) {
    try {
      tracks = tracks.concat(await fetchFeed(c))
    } catch (e) {
      errors.push(`quadslab.io: ${msg(e)}`)
    }
  }
  const sunoSongs = (await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []
  const fromSite = new Set(tracks.map((t) => t.sunoId).filter(Boolean))
  tracks = tracks.concat(sunoSongs.filter((x) => !fromSite.has(x.id)).map(sunoTrack))
  const folder = (c.settings.get<string>('localFolder') ?? '').trim()
  if (folder) {
    try {
      const entries = await c.fs.list(folder, 'home')
      const files = entries.filter((e) => e.kind === 'file')
      const modified = new Map(files.map((e) => [e.name, e.modifiedAt]))
      tracks = tracks.concat(
        localTracks(folder, files.map((e) => e.name)).map((t) => ({ ...t, createdAt: modified.get(t.path!.split('/').pop()!) ?? null })),
      )
    } catch (e) {
      errors.push(`Local folder: ${msg(e)}`)
    }
  }
  const prev = get()
  const keys = new Set(tracks.map((t) => t.key))
  const kept = prev.queue.filter((k) => keys.has(k))
  const added = tracks.map((t) => t.key).filter((k) => !kept.includes(k))
  set({
    tracks,
    queue: prev.shuffle ? kept.concat(shuffled(added)) : sortTracks(tracks, prev.sort),
    current: prev.current && keys.has(prev.current) ? prev.current : null,
    libraryLoading: false,
    error: errors.length ? errors.join(' · ') : null,
  })
  void fillLengths()
  if (!coversChecked) {
    coversChecked = true
    void refreshCovers()
  }
}
let coversChecked = false

async function fetchFeed(c: PluginContext): Promise<Track[]> {
  const res = await c.http.fetch(QUADSLAB_FEED, { timeoutMs: 20_000, headers: { accept: 'application/json' } })
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
  const tracks = parseQuadslabFeed(res.json())
  feedLoadedAt = Date.now()
  return tracks
}

/** Refresh the signed URLs of quadslab.io tracks when they are about to expire. */
async function freshUrl(t: Track): Promise<string> {
  if (Date.now() - feedLoadedAt < FEED_MAX_AGE_MS && t.audioUrl) return t.audioUrl
  const fresh = await fetchFeed(ctx!)
  const byKey = new Map(fresh.map((f) => [f.key, f]))
  set({ tracks: get().tracks.map((x) => byKey.get(x.key) ?? x) })
  const f = byKey.get(t.key)
  if (!f?.audioUrl) throw new Error('track no longer on quadslab.io')
  return f.audioUrl
}

// ---------------------------------------------------------------------------
// audio
// ---------------------------------------------------------------------------

function extOf(t: Track): string {
  return (t.audioUrl ? new URL(t.audioUrl).pathname : t.path ?? '').split('.').pop()?.toLowerCase() || 'mp3'
}

async function readBytes(t: Track): Promise<Uint8Array> {
  const c = ctx!
  if (t.source === 'local') return c.fs.readBytes(t.path!, 'home')
  if (t.source === 'suno') {
    // the file you downloaded from Suno, copied into the plugin's data folder
    if (!t.path) throw new Error('no audio yet: download it from Suno, then use “Add file…” in the Library')
    return c.fs.readBytes(t.path, 'pluginData')
  }
  const cachePath = `cache/${t.id}.${extOf(t)}`
  const cache = c.settings.get<boolean>('cacheAudio') !== false
  if (cache) {
    try {
      if (await c.fs.stat(cachePath, 'pluginData')) return await c.fs.readBytes(cachePath, 'pluginData')
    } catch { /* fall through to download */ }
  }
  const res = await c.http.fetch(await freshUrl(t), { timeoutMs: 120_000 })
  if (res.status !== 200) throw new Error(`download failed (HTTP ${res.status})`)
  if (cache) void c.fs.writeBytes(cachePath, res.body, 'pluginData').catch((e) => c.log.warn('music cache write failed:', e))
  return res.body
}

async function blobUrl(t: Track): Promise<string> {
  const hit = blobs.get(t.key)
  if (hit) {
    blobs.delete(t.key)
    blobs.set(t.key, hit)
    return hit
  }
  const bytes = await readBytes(t)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: t.mime }))
  blobs.set(t.key, url)
  while (blobs.size > BLOB_KEEP) {
    const [k, u] = blobs.entries().next().value as [string, string]
    if (k === get().current) break
    blobs.delete(k)
    URL.revokeObjectURL(u)
  }
  return url
}

async function loadLocalLyrics(t: Track): Promise<void> {
  if (t.source !== 'local' || !t.lyricsPath || get().localLyrics[t.key] !== undefined) return
  try {
    const text = await ctx!.fs.readText(t.lyricsPath, 'home')
    set({ localLyrics: { ...get().localLyrics, [t.key]: text } })
  } catch { /* no lyrics */ }
}

function ensureGraph(): void {
  if (!audio || audioCtx) return
  try {
    audioCtx = new AudioContext()
    analyser = audioCtx.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.8
    const srcNode = audioCtx.createMediaElementSource(audio)
    srcNode.connect(analyser)
    analyser.connect(audioCtx.destination)
  } catch (e) {
    ctx?.log.warn('music: no Web Audio, visualizer off:', e)
  }
}

/** Play a track by key (or resume the current one when no key is given). */
export async function play(key?: string): Promise<void> {
  if (remote('play', [key ?? null])) return
  const a = audio
  if (!a) return
  ensureGraph()
  void audioCtx?.resume()
  const s = get()
  const target = key ?? s.current ?? s.queue[0]
  if (!target) return
  if (target === s.current && a.src) {
    await a.play().catch(() => undefined)
    return
  }
  const t = s.tracks.find((x) => x.key === target)
  if (!t) return
  const token = ++loadToken
  a.pause()
  set({ current: t.key, loading: true, error: null, time: 0, duration: lengthOf(t) ?? 0 })
  updateMetadata(t)
  void loadLocalLyrics(t)
  try {
    const url = await blobUrl(t)
    if (token !== loadToken) return
    a.src = url
    await a.play()
    set({ loading: false })
    void prefetchNext()
  } catch (e) {
    if (token !== loadToken) return
    set({ loading: false, playing: false, error: `${t.title}: ${msg(e)}` })
  }
}

export function pause(): void {
  if (remote('pause', [])) return
  audio?.pause()
}

export function togglePlay(): void {
  if (remote('togglePlay', [])) return
  if (get().playing) pause()
  else void play()
}

function neighbour(step: 1 | -1, wrap: boolean): string | null {
  const { queue, current } = get()
  if (queue.length === 0) return null
  const i = current ? queue.indexOf(current) : -1
  const j = i + step
  if (j >= 0 && j < queue.length) return queue[j]
  return wrap ? queue[(j + queue.length) % queue.length] : null
}

export function next(): void {
  if (remote('next', [])) return
  const k = neighbour(1, true)
  if (k) void play(k)
}

export function previous(): void {
  if (remote('previous', [])) return
  if (audio && audio.currentTime > 4) {
    audio.currentTime = 0
    return
  }
  const k = neighbour(-1, true)
  if (k) void play(k)
}

async function onEnded(): Promise<void> {
  const { repeat } = get()
  if (repeat === 'one' && audio) {
    audio.currentTime = 0
    await audio.play().catch(() => undefined)
    return
  }
  const k = neighbour(1, repeat === 'all')
  if (k) await play(k)
}

async function prefetchNext(): Promise<void> {
  const k = neighbour(1, get().repeat === 'all')
  const t = get().tracks.find((x) => x.key === k)
  if (t && !blobs.has(t.key)) await blobUrl(t).catch(() => undefined)
}

export function setLyricOffset(key: string, seconds: number): void {
  if (remote('setLyricOffset', [key, seconds])) return
  const lyricOffsets = { ...get().lyricOffsets }
  if (Math.abs(seconds) < 0.05) delete lyricOffsets[key]
  else lyricOffsets[key] = Math.round(seconds * 10) / 10
  set({ lyricOffsets })
  void ctx?.storage.set('lyricOffsets', lyricOffsets)
}

export function setVizMode(mode: string): void {
  if (remote('setVizMode', [mode])) return
  set({ vizMode: mode })
}

export function seek(seconds: number): void {
  if (remote('seek', [seconds])) return
  if (audio && Number.isFinite(seconds)) audio.currentTime = Math.max(0, seconds)
}

export function setVolume(v: number): void {
  if (remote('setVolume', [v])) return
  set({ volume: Math.min(1, Math.max(0, v)), muted: false })
}

export function toggleMute(): void {
  if (remote('toggleMute', [])) return
  set({ muted: !get().muted })
}

export function setSort(mode: SortMode): void {
  if (remote('setSort', [mode])) return
  set({ sort: mode, ...(get().shuffle ? {} : { queue: sortTracks(get().tracks, mode) }) })
}

export function toggleShuffle(): void {
  if (remote('toggleShuffle', [])) return
  const s = get()
  const on = !s.shuffle
  const base = sortTracks(s.tracks, s.sort)
  const queue = on ? (s.current ? [s.current, ...shuffled(base.filter((k) => k !== s.current))] : shuffled(base)) : base
  set({ shuffle: on, queue })
}

export function cycleRepeat(): void {
  if (remote('cycleRepeat', [])) return
  const order: RepeatMode[] = ['off', 'all', 'one']
  set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] })
}

/** Remove kept downloads; returns how many files were removed. */
export async function clearCache(): Promise<number> {
  const c = ctx
  if (!c) return 0
  const entries = await c.fs.list('cache', 'pluginData').catch(() => [])
  await c.fs.remove('cache', 'pluginData', { recursive: true }).catch(() => undefined)
  return entries.length
}

// ---------------------------------------------------------------------------
// cover art and its colors
// ---------------------------------------------------------------------------

let coverUrl: string | null = null
let coverToken = 0

async function coverBytes(t: Track): Promise<Uint8Array | null> {
  const c = ctx!
  if (!t.coverUrl) return null
  const cachePath = t.source === 'suno' ? `suno/${t.id}.jpeg` : `cache/${t.id}.cover`
  try {
    if (await c.fs.stat(cachePath, 'pluginData')) return await c.fs.readBytes(cachePath, 'pluginData')
  } catch { /* download */ }
  let url = t.coverUrl
  if (t.source === 'quadslab' && Date.now() - feedLoadedAt > FEED_MAX_AGE_MS) {
    await freshUrl(t).catch(() => undefined)
    url = get().tracks.find((x) => x.key === t.key)?.coverUrl ?? url
  }
  const res = await c.http.fetch(url, { timeoutMs: 30_000 })
  if (res.status !== 200) return null
  void c.fs.writeBytes(cachePath, res.body, 'pluginData').catch(() => undefined)
  return res.body
}

async function paletteOf(blob: Blob): Promise<Palette> {
  const bmp = await createImageBitmap(blob, { resizeWidth: 40, resizeHeight: 40, resizeQuality: 'medium' })
  const canvas = document.createElement('canvas')
  canvas.width = 40
  canvas.height = 40
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.drawImage(bmp, 0, 0)
  bmp.close()
  return pickPalette(g.getImageData(0, 0, 40, 40).data)
}

async function loadCover(t: Track | null): Promise<void> {
  const token = ++coverToken
  if (!t || !ctx) {
    set({ cover: null, palette: DEFAULT_PALETTE })
    return
  }
  try {
    const bytes = await coverBytes(t)
    if (token !== coverToken) return
    if (!bytes) {
      set({ cover: null, palette: DEFAULT_PALETTE })
      return
    }
    const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' })
    const url = URL.createObjectURL(blob)
    const palette = await paletteOf(blob).catch(() => DEFAULT_PALETTE)
    if (token !== coverToken) {
      URL.revokeObjectURL(url)
      return
    }
    const old = coverUrl
    coverUrl = url
    set({ cover: url, palette })
    if (old) setTimeout(() => URL.revokeObjectURL(old), 2000)
  } catch (e) {
    ctx?.log.warn('music: cover failed:', e)
    if (token === coverToken) set({ cover: null, palette: DEFAULT_PALETTE })
  }
}

// ---------------------------------------------------------------------------
// audio analysis shared by every visualizer (one read per animation frame)
// ---------------------------------------------------------------------------

export interface AudioFrame {
  freq: Uint8Array
  wave: Uint8Array
  /** 0…1 levels of low / middle / high frequencies. */
  bass: number
  mid: number
  treble: number
  /** A bass hit this frame. */
  beat: boolean
  /** Music is playing and the analyser runs. */
  live: boolean
}

const frame: AudioFrame = { freq: new Uint8Array(1024), wave: new Uint8Array(2048), bass: 0, mid: 0, treble: 0, beat: false, live: false }
let frameAt = -1
let bassAvg = 0
let lastBeat = 0

/** The current audio frame; cheap to call from several canvases in the same animation frame. */
export function audioFrame(now: number): AudioFrame {
  if (IS_REMOTE) return remoteFrame(now)
  if (now === frameAt) return frame
  frameAt = now
  const an = analyser
  frame.live = !!an && get().playing
  if (!frame.live || !an) {
    frame.freq.fill(0)
    frame.wave.fill(128)
    frame.bass *= 0.9
    frame.mid *= 0.9
    frame.treble *= 0.9
    frame.beat = false
    return frame
  }
  if (frame.freq.length !== an.frequencyBinCount) frame.freq = new Uint8Array(an.frequencyBinCount)
  if (frame.wave.length !== an.fftSize) frame.wave = new Uint8Array(an.fftSize)
  an.getByteFrequencyData(frame.freq)
  an.getByteTimeDomainData(frame.wave)
  const hzPerBin = (audioCtx?.sampleRate ?? 44100) / an.fftSize
  const avg = (lo: number, hi: number) => {
    const a = Math.max(0, Math.floor(lo / hzPerBin))
    const b = Math.min(frame.freq.length, Math.max(a + 1, Math.floor(hi / hzPerBin)))
    let sum = 0
    for (let i = a; i < b; i++) sum += frame.freq[i]
    return sum / (b - a) / 255
  }
  frame.bass = avg(30, 150)
  frame.mid = avg(400, 2500)
  frame.treble = avg(4000, 14000)
  bassAvg = bassAvg * 0.95 + frame.bass * 0.05
  frame.beat = frame.bass > 0.45 && frame.bass > bassAvg * 1.18 && now - lastBeat > 250
  if (frame.beat) lastBeat = now
  return frame
}

// ---------------------------------------------------------------------------
// Suno: add songs by link, sign in for word timings
//
// Songs come from Suno's public pages and CDN (no sign-in). Word timings come from Suno's own
// (unofficial) aligned-lyrics endpoint, which needs the user's session token: it is pasted in the
// Library, kept in memory for this session only, and sent nowhere but Suno.
// ---------------------------------------------------------------------------

const SUNO_API = 'https://studio-api-prod.suno.com'
let sunoToken: string | null = null

/**
 * Download a song the way Suno's own Download button does for this account: suno.com hands out
 * a short-lived link to the MP3 (for songs the account has unlocked), which is fetched once and
 * kept in the plugin's data folder. Returns the stored path.
 */
async function officialDownload(id: string): Promise<string> {
  const c = ctx!
  let info: { ok?: boolean; status?: string; download_url?: string; detail?: string } = {}
  for (let tries = 0; tries < 6; tries++) {
    info = (await sunoGet(`/a/api/download/clip/${id}?format=mp3`, 'https://suno.com')) as typeof info
    if (info.download_url) break
    if (info.status && info.status !== 'ready') {
      await new Promise((r) => setTimeout(r, 1500))
      continue
    }
    break
  }
  if (!info.download_url) throw new Error(info.detail ?? 'Suno did not offer a download (is the song unlocked on your account?)')
  const host = new URL(info.download_url).host
  if (!DOWNLOAD_HOSTS.includes(host)) throw new Error(`Suno's download comes from an address this plugin does not know yet (${host})`)
  const res = await c.http.fetch(info.download_url, { timeoutMs: 180_000 })
  if (res.status !== 200) throw new Error(`the download failed (HTTP ${res.status})`)
  const path = `suno/${id}.mp3`
  await c.fs.writeBytes(path, res.body, 'pluginData')
  return path
}

/** Where Suno's download links point (each needs a `network:` permission). */
const DOWNLOAD_HOSTS = ['suno-data-uploads.s3.amazonaws.com']

function task(message: string | null, busy = false, error = false) {
  set({ sunoTask: { busy, message, error } })
}

let expiryTimer = 0

/** Seconds since the epoch when a JWT expires (null when it cannot be read). */
function jwtExpiry(token: string): number | null {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const exp = (JSON.parse(atob(part)) as { exp?: number }).exp
    return typeof exp === 'number' ? exp : null
  } catch {
    return null
  }
}

export function setSunoToken(token: string | null): void {
  if (remote('setSunoToken', [token])) return
  const t = (token ?? '').trim().replace(/^bearer\s+/i, '')
  sunoToken = t || null
  window.clearTimeout(expiryTimer)
  // Suno's session tokens last minutes: show the sign-in again when this one runs out
  const exp = sunoToken ? jwtExpiry(sunoToken) : null
  if (sunoToken && exp) {
    const ms = exp * 1000 - Date.now() - 15_000
    if (ms <= 0) sunoToken = null
    else expiryTimer = window.setTimeout(() => setSunoToken(null), ms)
  }
  set({ sunoSignedIn: !!sunoToken, sunoExpiresAt: sunoToken && exp ? exp * 1000 : null })
  if (sunoToken && get().sunoQueue.length) void runQueue()
  else if (sunoToken) void backfillSuno()
}

/** Songs added before dates were kept: look them up (and catch any missing lyric sync). */
let backfilling = false
async function backfillSuno(): Promise<void> {
  const c = ctx
  if (!c || backfilling || IS_REMOTE) return
  backfilling = true
  try {
    const list = (await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []
    for (const song of list.filter((x) => x.createdAt === undefined)) {
      if (!sunoToken) break
      await refreshSunoSong(song.id).catch(() => undefined)
      await new Promise((r) => setTimeout(r, 300))
    }
  } finally {
    backfilling = false
  }
}

// ---------------------------------------------------------------------------
// Inbox: a text file of Suno links dropped into <plugin data>/inbox is queued and imported
// (after the one-click sign-in when needed), then removed. Lets a helper add songs for you.
// ---------------------------------------------------------------------------

async function startInbox(c: PluginContext): Promise<void> {
  const queued = await c.storage.get<string[]>('sunoQueue').catch(() => undefined)
  if (Array.isArray(queued) && queued.length) set({ sunoQueue: queued })
  await c.fs.mkdir('inbox', 'pluginData').catch(() => undefined)
  try {
    const sub = c.fs.watch('inbox', 'pluginData', () => void readInbox())
    disposers.push(sub)
  } catch (e) {
    c.log.warn('music: cannot watch the inbox:', e)
  }
  // file-change events are not guaranteed for the plugin data folder: also look every few seconds
  const poll = window.setInterval(() => void readInbox(), 4000)
  disposers.push(() => window.clearInterval(poll))
  await readInbox()
}

let readingInbox = false
async function readInbox(): Promise<void> {
  const c = ctx
  if (!c || readingInbox) return
  readingInbox = true
  try {
    const files = (await c.fs.list('inbox', 'pluginData').catch(() => [])).filter((e) => e.kind === 'file' && /\.txt$/i.test(e.name))
    if (!files.length) return
    const found: string[] = []
    for (const f of files) {
      const text = await c.fs.readText(`inbox/${f.name}`, 'pluginData').catch(() => '')
      for (const piece of text.split(/[\s,]+/)) if (parseSunoInput(piece)) found.push(piece.trim())
      await c.fs.remove(`inbox/${f.name}`, 'pluginData').catch(() => undefined)
    }
    const queue = [...new Set([...get().sunoQueue, ...found])]
    set({ sunoQueue: queue })
    await c.storage.set('sunoQueue', queue)
    if (!queue.length) return
    if (sunoToken) void runQueue()
    else {
      task(`${queue.length} songs are waiting to be added. Click “Connect QuadFlow” in the Suno window to start.`)
      void signInWithSuno()
    }
  } finally {
    readingInbox = false
  }
}

let runningQueue = false
async function runQueue(): Promise<void> {
  if (runningQueue || !sunoToken) return
  const queue = get().sunoQueue
  if (!queue.length) return
  runningQueue = true
  try {
    await importFromSuno(queue.join(' '))
    // keep only what still has no audio (e.g. a song that is not unlocked yet)
    const added = new Set(get().tracks.filter((t) => t.source === 'suno' && t.path).map((t) => t.sunoId))
    const left = queue.filter((q) => {
      const p = parseSunoInput(q)
      return !(p && 'id' in p && added.has(p.id))
    })
    set({ sunoQueue: left })
    await ctx?.storage.set('sunoQueue', left)
  } finally {
    runningQueue = false
  }
}

/** GET a Suno API path as the signed-in account: `base` is Suno's studio API or suno.com's own. */
async function sunoGet(path: string, base = SUNO_API): Promise<unknown> {
  const c = ctx!
  if (!sunoToken) throw new Error('Not signed in to Suno')
  const headers = { authorization: `Bearer ${sunoToken}`, accept: 'application/json' }
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await c.http.fetch(`${base}${path}`, { headers, timeoutMs: 20_000 })
    if (res.status === 401 || res.status === 403) {
      setSunoToken(null)
      throw new Error('Suno sign-in expired: sign in again (one click)')
    }
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
      continue
    }
    if (res.status !== 200) throw new Error(`Suno answered HTTP ${res.status}`)
    return res.json()
  }
  throw new Error('Suno is rate-limiting; try again in a minute')
}

// One-click sign-in: suno.com opens in a QuadFlow window; a "Connect QuadFlow" button added to
// the page copies the session token (tagged with a one-time marker) to the clipboard, where the
// plugin picks it up, then clears the clipboard and closes the window. QuadFlow plugin windows
// cannot return values directly, so the clipboard is the bridge.

let signIn: { stop: () => void } | null = null

const connectScript = (nonce: string) => `(() => {
  if (document.getElementById('qf-connect')) return;
  const b = document.createElement('button');
  b.id = 'qf-connect';
  b.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:14px 22px;border:0;border-radius:999px;font:700 15px system-ui,sans-serif;color:#0b0b0f;background:linear-gradient(135deg,#f97316,#db2777);box-shadow:0 10px 30px rgba(0,0,0,.45);cursor:pointer';
  const signedIn = () => !!(window.Clerk && window.Clerk.session) || /(^|; )__session=/.test(document.cookie);
  const label = () => { if (!b.dataset.done) b.textContent = signedIn() ? 'Connect QuadFlow' : 'Sign in above, then click here'; };
  label();
  setInterval(label, 1000);
  b.onclick = async () => {
    try {
      let t = null;
      if (window.Clerk && window.Clerk.session) t = await window.Clerk.session.getToken();
      if (!t) { const m = document.cookie.match(/(?:^|; )__session=([^;]+)/); if (m) t = decodeURIComponent(m[1]); }
      if (!t) { b.textContent = 'Sign in to Suno first'; return; }
      await navigator.clipboard.writeText('QFSUNO:${nonce}:' + t);
      b.dataset.done = '1';
      b.textContent = 'Connected \\u2713 \\u2014 closing\\u2026';
    } catch (e) { b.textContent = 'Could not connect: ' + (e && e.message || e); }
  };
  document.body.appendChild(b);
})();`

/** Open suno.com to sign in; resolves when the token arrives (or after 5 minutes). */
export async function signInWithSuno(): Promise<void> {
  if (remote('signInWithSuno', [])) return
  const c = ctx!
  signIn?.stop()
  if (!c.api.has('native.openWindow')) {
    task('This QuadFlow cannot open sign-in windows: paste a token instead.', false, true)
    return
  }
  const nonce = Math.random().toString(36).slice(2, 10)
  task('Sign in to Suno in the window that opened, then click “Connect QuadFlow”.', true)
  let win: { eval(js: string): Promise<void>; close(): Promise<void> }
  try {
    win = await c.native.openWindow({ url: 'https://suno.com/', title: 'Sign in to Suno — QuadFlow', width: 560, height: 820 })
  } catch (e) {
    task(`Could not open the sign-in window: ${msg(e)}`, false, true)
    return
  }
  const started = Date.now()
  let stopped = false
  const stop = () => {
    stopped = true
    window.clearInterval(inject)
    window.clearInterval(poll)
    if (signIn?.stop === stop) signIn = null
  }
  signIn = { stop }
  // keep the button on the page across Suno's navigations
  const inject = window.setInterval(() => void win.eval(connectScript(nonce)).catch(() => undefined), 1200)
  void win.eval(connectScript(nonce)).catch(() => undefined)
  const marker = new RegExp(`^QFSUNO:${nonce}:(\\S+)$`)
  const poll = window.setInterval(async () => {
    if (stopped) return
    if (Date.now() - started > 5 * 60_000) {
      stop()
      task('Sign-in timed out. Try again.', false, true)
      return
    }
    let text = ''
    try {
      text = (await c.clipboard.readText()).trim()
    } catch {
      return
    }
    const m = marker.exec(text)
    if (!m) return
    stop()
    await c.clipboard.writeText('').catch(() => undefined)
    setSunoToken(m[1])
    task('Signed in to Suno.')
    setTimeout(() => void win.close().catch(() => undefined), 900)
  }, 700)
}

/** Word timings of one Suno clip, matched to the lyrics shown for `t`. */
async function syncOne(t: Track): Promise<number> {
  const body = await sunoGet(`/api/gen/${t.sunoId}/aligned_lyrics/v2/`)
  const words = (Array.isArray(body) ? body : (body as { aligned_words?: unknown })?.aligned_words) as AlignedWord[] | undefined
  if (!Array.isArray(words) || !words.length) throw new Error('no timings')
  const raw = get().localLyrics[t.key] ?? t.lyrics
  const lines = parseLyrics(raw).lines
  const sync = alignLines(lines, words)
  const synced = { ...get().synced, [t.key]: sync }
  set({ synced })
  await ctx!.storage.set('synced', synced as unknown as JsonValue)
  return matchedShare(lines, words)
}

/** Fetch Suno's word timings for every song that has a Suno id (or only `keys`). */
export async function syncSunoLyrics(keys?: string[] | null, force = false): Promise<void> {
  if (remote('syncSunoLyrics', [keys ?? null, force])) return
  if (!sunoToken) {
    task('Sign in to Suno first.', false, true)
    return
  }
  const todo = get().tracks.filter((t) => t.sunoId && t.lyrics && (keys ? keys.includes(t.key) : force || !get().synced[t.key]))
  if (!todo.length) {
    task('Every song with a Suno id is already synced.')
    return
  }
  let done = 0
  const weak: string[] = []
  for (const t of todo) {
    task(`Syncing lyrics ${done + 1} of ${todo.length}: ${t.title}…`, true)
    try {
      const share = await syncOne(t)
      if (share < 0.6) weak.push(t.title)
      done++
    } catch (e) {
      const m = msg(e)
      if (/sign-in expired|rate-limiting/.test(m)) {
        task(`${m} (${done} of ${todo.length} synced).`, false, true)
        return
      }
      weak.push(`${t.title} (${m})`)
    }
    await new Promise((r) => setTimeout(r, 350))
  }
  task(`Synced ${done} of ${todo.length} songs.${weak.length ? ` Check: ${weak.join(', ')}.` : ''}`)
}

/** Add a song from a Suno link or id: audio and cover saved locally, lyrics from the song page. */
/** Add songs from Suno: one link or id, or many (separated by spaces, commas or new lines). */
export async function importFromSuno(text: string): Promise<void> {
  if (remote('importFromSuno', [text])) return
  const items = text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)
  if (items.length <= 1) {
    await importOne(items[0] ?? '')
    return
  }
  const results: string[] = []
  let ok = 0
  for (const [i, item] of items.entries()) {
    task(`Adding ${i + 1} of ${items.length}…`, true)
    const r = await importOne(item, `${i + 1} of ${items.length}: `)
    if (r.ok) ok++
    else results.push(r.message)
  }
  task(`Added ${ok} of ${items.length} songs.${results.length ? ` Problems: ${results.join(' · ')}` : ''}`, false, results.length > 0)
}

async function importOne(input: string, prefix = ''): Promise<{ ok: boolean; message: string }> {
  const c = ctx!
  const parsed = parseSunoInput(input)
  if (!parsed) {
    task('That is not a Suno link or song id.', false, true)
    return { ok: false, message: `“${input.slice(0, 40)}” is not a Suno link` }
  }
  try {
    task(`${prefix}Finding the song on Suno…`, true)
    let id = 'id' in parsed ? parsed.id : null
    if (!id && 'short' in parsed) {
      const res = await c.http.fetch(`https://suno.com/s/${parsed.short}`, { timeoutMs: 20_000 })
      const loc = res.headers['location'] ?? res.headers['Location'] ?? ''
      id = parseSunoInput(loc)?.hasOwnProperty('id') ? (parseSunoInput(loc) as { id: string }).id : parseSunoPage(res.text()).id
    }
    if (!id) throw new Error('could not find the song id behind that link')
    const existing = get().tracks.find((t) => t.source === 'suno' && t.sunoId === id)
    if (existing) {
      if (existing.path) {
        // already here: bring its title, lyrics and cover up to date with Suno, sync if needed
        if (sunoToken) await refreshSunoSong(existing.id).catch((e) => ctx?.log.warn('music: refresh failed:', e))
        task(`“${get().tracks.find((t) => t.key === existing.key)?.title ?? existing.title}” is up to date.`)
        return { ok: true, message: '' }
      }
      // in the list but no audio yet (e.g. it was not unlocked then): try the download again
      await addSunoFile(existing.id, true)
      const now = get().tracks.find((t) => t.key === existing.key)
      return now?.path ? { ok: true, message: '' } : { ok: false, message: `“${existing.title}” still has no audio (unlocked on Suno?)` }
    }
    // details: the API when signed in, else the public song page
    let title: string | null = null
    let artist: string | null = null
    let lyrics: string | null = null
    let duration: number | null = null
    let audioUrl: string | null = null
    let imageUrl: string | null = null
    let createdAt: string | null = null
    if (sunoToken) {
      try {
        const clip = (await sunoGet(`/api/clip/${id}`)) as {
          title?: string
          display_name?: string
          audio_url?: string
          image_url?: string
          image_large_url?: string
          created_at?: string
          metadata?: { prompt?: string; duration?: number }
        }
        createdAt = clip.created_at || null
        title = clip.title || null
        artist = clip.display_name || null
        lyrics = clip.metadata?.prompt || null
        duration = typeof clip.metadata?.duration === 'number' ? Math.round(clip.metadata.duration) : null
        audioUrl = clip.audio_url || null
        imageUrl = clip.image_large_url || clip.image_url || null
      } catch { /* fall back to the page */ }
    }
    // the song page: the cover it shows (custom artwork has its own image id), and details
    let pageImage: string | null = null
    {
      const page = await c.http.fetch(`https://suno.com/song/${id}`, { timeoutMs: 20_000 })
      if (page.status === 200) {
        const p = parseSunoPage(page.text())
        title ||= p.title
        artist ||= p.artist
        lyrics ||= p.lyrics
        pageImage = p.image
      }
    }
    void audioUrl // Suno's own stream is encrypted for its player: the audio comes from your download
    const coverSrc = [pageImage, imageUrl].find((u) => u && isAllowedHost(u)) ?? sunoCoverUrl(id)
    await saveCover(id, coverSrc)
    const song: SunoSong = { id, title: title ?? 'Untitled', artist: artist ?? 'Suno', lyrics, durationSeconds: duration, addedAt: Date.now(), coverUrl: coverSrc, createdAt }
    // the file Suno's Download button saved, if it is in Downloads already
    // the audio: Suno's own download for your account when signed in, else a file in Downloads
    let how = ''
    let downloadError = ''
    if (sunoToken) {
      task(`Downloading “${song.title}” from your Suno account…`, true)
      try {
        song.file = await officialDownload(id)
        how = 'downloaded from your Suno account'
      } catch (e) {
        downloadError = msg(e)
      }
    }
    if (!song.file) {
      const found = await findDownload(song.title)
      if (found) {
        song.file = await copyAudio(id, found.read, found.name)
        how = `with ${found.name} from your Downloads`
      }
    }
    await saveSunoSong(song)
    task(
      song.file
        ? `Added “${song.title}”, ${how}.${sunoToken ? ' Syncing its lyrics…' : ''}`
        : downloadError
          ? `Added “${song.title}”, but the download failed: ${downloadError}. Click “Add file…” next to it to pick the file instead.`
          : `Added “${song.title}”. Sign in to Suno to download it automatically, or click “Add file…” next to it.`,
      !!(song.file && sunoToken),
      !song.file && !!downloadError,
    )
    if (sunoToken && lyrics) await syncSunoLyrics([`suno:${id}`])
    return song.file ? { ok: true, message: '' } : { ok: false, message: `“${song.title}” has no audio yet${downloadError ? ` (${downloadError})` : ''}` }
  } catch (e) {
    task(`Could not add it: ${msg(e)}`, false, true)
    return { ok: false, message: `${input.slice(0, 40)}: ${msg(e)}` }
  }
}

/** Download a cover into the plugin's data folder (replacing an older one). */
async function saveCover(id: string, url: string): Promise<boolean> {
  const res = await ctx!.http.fetch(url, { timeoutMs: 30_000 }).catch(() => null)
  if (res?.status !== 200) return false
  await ctx!.fs.writeBytes(`suno/${id}.jpeg`, res.body, 'pluginData').catch(() => undefined)
  return true
}

/**
 * Songs added before covers were read from the song page got Suno's generated art: look up the
 * cover each page shows (custom artwork) once, in the background.
 */
async function refreshCovers(): Promise<void> {
  const c = ctx
  if (!c || IS_REMOTE) return
  const list = (await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []
  const todo = list.filter((s) => !s.coverUrl)
  if (!todo.length) return
  for (const song of todo) {
    try {
      const page = await c.http.fetch(`https://suno.com/song/${song.id}`, { timeoutMs: 20_000 })
      const img = page.status === 200 ? parseSunoPage(page.text()).image : null
      const url = img && isAllowedHost(img) ? img : sunoCoverUrl(song.id)
      if (await saveCover(song.id, url)) song.coverUrl = url
    } catch { /* try again next time */ }
  }
  await c.storage.set('sunoSongs', list as unknown as JsonValue)
  await loadLibrary()
  const cur = currentTrack()
  if (cur && todo.some((s) => `suno:${s.id}` === cur.key)) void loadCover(cur)
}

/** Update a saved Suno song from the account's copy (renamed songs, edited lyrics, new cover). */
async function refreshSunoSong(id: string): Promise<void> {
  const c = ctx!
  const list = (await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []
  const song = list.find((x) => x.id === id)
  if (!song) return
  const clip = (await sunoGet(`/api/clip/${id}`)) as {
    title?: string
    display_name?: string
    image_url?: string
    image_large_url?: string
    created_at?: string
    metadata?: { prompt?: string; duration?: number }
  }
  song.createdAt = clip.created_at ?? song.createdAt ?? null
  const lyrics = clip.metadata?.prompt || song.lyrics
  const lyricsChanged = lyrics !== song.lyrics
  if (clip.title) song.title = clip.title
  if (clip.display_name) song.artist = clip.display_name
  song.lyrics = lyrics
  if (typeof clip.metadata?.duration === 'number') song.durationSeconds = Math.round(clip.metadata.duration)
  const img = clip.image_large_url || clip.image_url
  if (img && isAllowedHost(img) && img !== song.coverUrl && (await saveCover(id, img))) song.coverUrl = img
  await saveSunoSong(song)
  const key = `suno:${id}`
  if (lyricsChanged && get().synced[key]) {
    const synced = { ...get().synced }
    delete synced[key]
    set({ synced })
    await c.storage.set('synced', synced as unknown as JsonValue)
  }
  if (song.lyrics && !get().synced[key]) await syncSunoLyrics([key])
  const cur = currentTrack()
  if (cur?.key === key) void loadCover(cur)
}

async function saveSunoSong(song: SunoSong): Promise<void> {
  const c = ctx!
  const list = ((await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []).filter((x) => x.id !== song.id)
  list.push(song)
  await c.storage.set('sunoSongs', list as unknown as JsonValue)
  await loadLibrary()
}

const AUDIO_EXT = /\.(mp3|m4a|wav|flac|ogg|aac)$/i
const loose = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')

/** The newest audio file in ~/Downloads whose name contains the song title. */
async function findDownload(title: string): Promise<{ name: string; read: () => Promise<Uint8Array> } | null> {
  const c = ctx!
  const want = loose(title)
  if (want.length < 3) return null
  const entries = await c.fs.list('Downloads', 'home').catch(() => [])
  const hit = entries
    .filter((e) => e.kind === 'file' && AUDIO_EXT.test(e.name) && loose(e.name.replace(AUDIO_EXT, '')).includes(want))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)[0]
  return hit ? { name: hit.name, read: () => c.fs.readBytes(`Downloads/${hit.name}`, 'home') } : null
}

/** Copy audio bytes into the plugin's data folder; returns the stored path. */
async function copyAudio(id: string, read: () => Promise<Uint8Array>, name: string): Promise<string> {
  const ext = (AUDIO_EXT.exec(name)?.[1] ?? 'mp3').toLowerCase()
  const path = `suno/${id}.${ext}`
  await ctx!.fs.writeBytes(path, await read(), 'pluginData')
  return path
}

/** "Add file…" for a Suno song: pick the downloaded file (or find it in Downloads). */
export async function addSunoFile(id: string, quiet = false): Promise<void> {
  if (remote('addSunoFile', [id, quiet])) return
  const c = ctx!
  const list = (await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []
  const song = list.find((x) => x.id === id)
  if (!song) return
  try {
    if (sunoToken) {
      task(`Downloading “${song.title}” from your Suno account…`, true)
      try {
        song.file = await officialDownload(id)
        await saveSunoSong(song)
        task(`“${song.title}” is ready to play.`)
        return
      } catch {
        /* fall back to a file */
      }
    }
    let found = await findDownload(song.title)
    if (!found) {
      if (quiet) return // no file picker during a batch
      const picked = await c.ui.pickFile({ filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'aac'] }] })
      if (!picked?.[0]) return
      const p = picked[0]
      found = { name: p.split(/[\\/]/).pop() ?? 'song.mp3', read: () => c.fs.readBytes(p, 'absolute') }
    }
    task(`Adding ${found.name}…`, true)
    song.file = await copyAudio(id, found.read, found.name)
    await saveSunoSong(song)
    task(`“${song.title}” is ready to play.`)
  } catch (e) {
    task(`Could not add the file: ${msg(e)}`, false, true)
  }
}

/** Hosts the plugin may fetch Suno covers from (its network permissions). */
const SUNO_MEDIA_HOSTS = ['cdn1.suno.ai', 'cdn2.suno.ai']

function isAllowedHost(url: string): boolean {
  try {
    return SUNO_MEDIA_HOSTS.includes(new URL(url).host)
  } catch {
    return false
  }
}

export async function removeSunoSong(id: string): Promise<void> {
  if (remote('removeSunoSong', [id])) return
  const c = ctx!
  const list = ((await c.storage.get<SunoSong[]>('sunoSongs').catch(() => undefined)) ?? []).filter((x) => x.id !== id)
  await c.storage.set('sunoSongs', list as unknown as JsonValue)
  for (const ext of ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'aac', 'jpeg']) await c.fs.remove(`suno/${id}.${ext}`, 'pluginData').catch(() => undefined)
  await loadLibrary()
}

// ---------------------------------------------------------------------------
// one player across windows
//
// A tile popped out into its own window loads the plugin again in that window. Only the main
// window plays; a pop-out is a remote: it mirrors the player's state, sends its button presses
// to the main window and receives the analyser data for its visualizers, over a BroadcastChannel
// (windows of the app share an origin).
// ---------------------------------------------------------------------------

/** True in a popped-out window: it controls the main window's player instead of playing itself. */
export const IS_REMOTE = typeof location !== 'undefined' && new URLSearchParams(location.search).get('floating') === 'true'

const CHANNEL = 'quadflow-plugin-music'
let chan: BroadcastChannel | null = null

/** Store fields mirrored to remotes (cover and palette are computed by each window). */
const SYNCED = [
  'tracks', 'queue', 'current', 'playing', 'loading', 'time', 'duration', 'volume', 'muted',
  'shuffle', 'repeat', 'libraryLoading', 'error', 'localLyrics', 'lyricOffsets', 'vizMode',
  'synced', 'sunoSignedIn', 'sunoExpiresAt', 'sunoTask', 'durations', 'sunoQueue', 'sort',
] as const
type Synced = Pick<PlayerState, (typeof SYNCED)[number]>

type LinkMsg =
  | { type: 'hello' }
  | { type: 'leader-up' }
  | { type: 'state'; state: Partial<Synced> }
  | { type: 'cmd'; name: string; args: unknown[] }
  | { type: 'want-frames' }
  | { type: 'frame'; freq: Uint8Array; wave: Uint8Array; bass: number; mid: number; treble: number; beat: boolean; live: boolean }

function post(m: LinkMsg) {
  try {
    chan?.postMessage(m)
  } catch { /* window closing */ }
}

function pick(st: PlayerState, prev?: PlayerState): Partial<Synced> {
  const out: Record<string, unknown> = {}
  for (const k of SYNCED) if (!prev || st[k] !== prev[k]) out[k] = st[k]
  return out as Partial<Synced>
}

/** In a remote: forward a command to the main window. Returns true when it was forwarded. */
function remote(name: string, args: unknown[]): boolean {
  if (!IS_REMOTE) return false
  post({ type: 'cmd', name, args })
  return true
}

const COMMANDS: Record<string, (...a: never[]) => unknown> = {
  loadLibrary, importFromSuno, removeSunoSong, setSunoToken, syncSunoLyrics, signInWithSuno, addSunoFile, play: (k: string | null) => play(k ?? undefined), pause, togglePlay, next, previous,
  setLyricOffset, setVizMode, setSort, seek, setVolume, toggleMute, toggleShuffle, cycleRepeat,
}

/** Main window: answer remotes, mirror state to them, stream analyser frames while one wants them. */
function bindLink(): void {
  if (typeof BroadcastChannel === 'undefined') return
  chan = new BroadcastChannel(CHANNEL)
  let framesUntil = 0
  let timer = 0
  const streamFrames = () => {
    if (performance.now() > framesUntil) {
      window.clearInterval(timer)
      timer = 0
      return
    }
    const f = audioFrame(performance.now())
    post({ type: 'frame', freq: f.freq.slice(0, 512), wave: f.wave.slice(0, 1024), bass: f.bass, mid: f.mid, treble: f.treble, beat: f.beat, live: f.live })
  }
  chan.onmessage = (e: MessageEvent<LinkMsg>) => {
    const m = e.data
    if (m.type === 'hello') post({ type: 'state', state: pick(get()) })
    else if (m.type === 'cmd') {
      const fn = COMMANDS[m.name]
      if (fn) void (fn as (...a: unknown[]) => unknown)(...m.args)
    } else if (m.type === 'want-frames') {
      framesUntil = performance.now() + 2000
      if (!timer) timer = window.setInterval(streamFrames, 33)
    }
  }
  disposers.push(usePlayer.subscribe((st, prev) => {
    const patch = pick(st, prev)
    if (Object.keys(patch).length) post({ type: 'state', state: patch })
  }))
  disposers.push(() => window.clearInterval(timer))
  post({ type: 'leader-up' })
}

let lastFrameAt = 0
let beatPending = false
let wantSentAt = 0

/** Remote: the last frame from the main window (asking for more while visualizers read them). */
function remoteFrame(now: number): AudioFrame {
  if (now - wantSentAt > 1000) {
    wantSentAt = now
    post({ type: 'want-frames' })
  }
  if (now - lastFrameAt > 300) {
    frame.freq.fill(0)
    frame.wave.fill(128)
    frame.live = false
  }
  // a beat counts once, though the remote may draw faster than frames arrive
  frame.beat = beatPending
  beatPending = false
  return frame
}

function bindRemote(c: PluginContext): void {
  if (typeof BroadcastChannel === 'undefined') return
  chan = new BroadcastChannel(CHANNEL)
  let synced = false
  chan.onmessage = (e: MessageEvent<LinkMsg>) => {
    const m = e.data
    if (m.type === 'state') {
      synced = true
      set(m.state)
    } else if (m.type === 'leader-up') post({ type: 'hello' })
    else if (m.type === 'frame') {
      if (frame.freq.length !== m.freq.length) frame.freq = new Uint8Array(m.freq.length)
      if (frame.wave.length !== m.wave.length) frame.wave = new Uint8Array(m.wave.length)
      frame.freq.set(m.freq)
      frame.wave.set(m.wave)
      frame.bass = m.bass
      frame.mid = m.mid
      frame.treble = m.treble
      beatPending ||= m.beat
      frame.live = m.live
      lastFrameAt = performance.now()
    }
  }
  // Ask until the main window answers (it may be starting up or reloading).
  post({ type: 'hello' })
  const retry = window.setInterval(() => (synced ? window.clearInterval(retry) : post({ type: 'hello' })), 1000)
  disposers.push(() => window.clearInterval(retry))
  disposers.push(usePlayer.subscribe((st, prev) => {
    if (st.current !== prev.current) void loadCover(st.tracks.find((t) => t.key === st.current) ?? null)
  }))
  const settingsSub = c.settings.onDidChange((key) => {
    if (key === 'quadslabEnabled' || key === 'localFolder') void loadLibrary()
  })
  disposers.push(settingsSub)
}

// ---------------------------------------------------------------------------
// OS media controls (media keys, Windows / macOS now-playing)
// ---------------------------------------------------------------------------

function setupMediaSession(): void {
  if (!('mediaSession' in navigator)) return
  const ms = navigator.mediaSession
  const h: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => void play()],
    ['pause', () => pause()],
    ['nexttrack', () => next()],
    ['previoustrack', () => previous()],
    ['seekto', (d) => d.seekTime !== undefined && seek(d.seekTime)],
  ]
  for (const [a, fn] of h) {
    try { ms.setActionHandler(a, fn) } catch { /* unsupported action */ }
  }
}

function updateMetadata(t: Track): void {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title,
    artist: t.artist,
    album: t.source === 'quadslab' ? 'Quads Lab' : 'Local',
    artwork: t.coverUrl ? [{ src: t.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
  })
}

// ---------------------------------------------------------------------------

function shuffled<T>(xs: T[]): T[] {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function msg(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'object' && e && 'message' in e) return String((e as { message: JsonValue }).message)
  return String(e)
}
