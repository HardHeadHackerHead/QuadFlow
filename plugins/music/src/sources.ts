/** Track sources: the quadslab.io feed and a local folder. Pure helpers (tested); I/O lives in player.ts. */
export type TrackSource = 'quadslab' | 'local' | 'suno'

export interface Track {
  /** Unique across sources: `<source>:<id>`. */
  key: string
  source: TrackSource
  id: string
  title: string
  artist: string
  genre: string | null
  durationSeconds: number | null
  lyrics: string | null
  /** quadslab: signed audio URL (expires after an hour). */
  audioUrl?: string
  coverUrl?: string | null
  /** The song's Suno clip id (quadslab.io songs imported from Suno, and songs added from Suno). */
  sunoId?: string | null
  /** When the song was made (Suno), published (quadslab.io) or last changed (local file); ms. */
  createdAt?: number | null
  /** When it was added to this library (Suno songs); ms. */
  addedAt?: number | null
  /** local: path relative to the home folder. */
  path?: string
  lyricsPath?: string
  mime: string
}

export const QUADSLAB_FEED = 'https://quadslab.io/api/music'
/** Signed URLs live an hour; reload the feed before using URLs older than this. */
export const FEED_MAX_AGE_MS = 45 * 60 * 1000

interface FeedTrack {
  id?: unknown
  title?: unknown
  artist?: unknown
  genre?: unknown
  lyrics?: unknown
  durationSeconds?: unknown
  audioUrl?: unknown
  coverArtUrl?: unknown
  sunoId?: unknown
  createdAt?: unknown
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

export function parseQuadslabFeed(json: unknown): Track[] {
  const tracks = (json as { tracks?: unknown })?.tracks
  if (!Array.isArray(tracks)) throw new Error('quadslab.io: unexpected response')
  return (tracks as FeedTrack[]).flatMap((t) => {
    const id = str(t.id)
    const audioUrl = str(t.audioUrl)
    if (!id || !audioUrl) return []
    return [
      {
        key: `quadslab:${id}`,
        source: 'quadslab' as const,
        id,
        title: str(t.title) ?? 'Untitled',
        artist: str(t.artist) ?? 'Quads Lab',
        genre: str(t.genre),
        durationSeconds: typeof t.durationSeconds === 'number' && t.durationSeconds > 0 ? t.durationSeconds : null,
        lyrics: str(t.lyrics),
        audioUrl,
        coverUrl: str(t.coverArtUrl),
        sunoId: str(t.sunoId),
        createdAt: str(t.createdAt) ? Date.parse(t.createdAt as string) || null : null,
        mime: mimeOf(new URL(audioUrl).pathname) ?? 'audio/mpeg',
      },
    ]
  })
}

const AUDIO: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  webm: 'audio/webm',
}

export function mimeOf(name: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return AUDIO[ext] ?? null
}

/** "1792191823614-Two_Nodes_Deep.mp3" → "Two Nodes Deep". */
export function titleFromFile(name: string): string {
  const base = name.replace(/\.[^.]+$/, '')
  const t = base
    .replace(/^\d{6,}[-_ ]+/, '')
    .replace(/^\d{1,3}[\s.\-_]+(?=\D)/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return t || base
}

/** Tracks of one folder listing; a `.lrc` (preferred) or `.txt` with the same name holds the lyrics. */
export function localTracks(folder: string, names: string[]): Track[] {
  const lower = new Map(names.map((n) => [n.toLowerCase(), n]))
  const join = (n: string) => (folder ? `${folder.replace(/[\\/]+$/, '')}/${n}` : n)
  return names
    .filter((n) => mimeOf(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((n) => {
      const stem = n.replace(/\.[^.]+$/, '').toLowerCase()
      const lyr = lower.get(`${stem}.lrc`) ?? lower.get(`${stem}.txt`)
      return {
        key: `local:${join(n)}`,
        source: 'local' as const,
        id: join(n),
        title: titleFromFile(n),
        artist: 'Local',
        genre: null,
        durationSeconds: null,
        lyrics: null,
        path: join(n),
        lyricsPath: lyr ? join(lyr) : undefined,
        coverUrl: null,
        mime: mimeOf(n)!,
      }
    })
}

/**
 * The home-relative form of a picked folder (`C:\Users\me\Music\Suno` → `Music/Suno`), so it can
 * be read again after a restart with `fs:read:home`. `null` when it is not under a home folder.
 */
export function homeRelative(abs: string): string | null {
  const m = /^(?:[A-Za-z]:[\\/]Users[\\/][^\\/]+|\/Users\/[^/]+|\/home\/[^/]+)(?:[\\/](.*))?$/.exec(abs.trim())
  if (!m) return null
  return (m[1] ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
}

export function formatTime(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return '–:––'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// Suno: songs added by link or id
// ---------------------------------------------------------------------------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** What the user pasted: a song id, or a short share id (`suno.com/s/abc`) to resolve first. */
export function parseSunoInput(input: string): { id: string } | { short: string } | null {
  const s = input.trim()
  const id = UUID.exec(s)
  if (id) return { id: id[0].toLowerCase() }
  const short = /suno\.com\/s\/([\w-]+)/i.exec(s) ?? /^([A-Za-z0-9]{8,24})$/.exec(s)
  return short ? { short: short[1] } : null
}

/** A song saved from Suno (kept in plugin storage). */
export interface SunoSong {
  id: string
  title: string
  artist: string
  lyrics: string | null
  durationSeconds: number | null
  addedAt: number
  /** The downloaded audio, copied into the plugin's data folder (`suno/<id>.<ext>`); none yet = needs a file. */
  file?: string
  /** The cover the song page shows (custom artwork has its own image id); unset = not looked up yet. */
  coverUrl?: string
  /** When the song was made on Suno (ISO time); unset = not looked up yet. */
  createdAt?: string | null
}

export const sunoCoverUrl = (id: string) => `https://cdn2.suno.ai/image_${id}.jpeg`

export function sunoTrack(s: SunoSong): Track {
  return {
    key: `suno:${s.id}`,
    source: 'suno',
    id: s.id,
    title: s.title,
    artist: s.artist,
    genre: null,
    durationSeconds: s.durationSeconds,
    lyrics: s.lyrics,
    coverUrl: s.coverUrl ?? sunoCoverUrl(s.id),
    path: s.file,
    sunoId: s.id,
    createdAt: s.createdAt ? Date.parse(s.createdAt) || null : null,
    addedAt: s.addedAt,
    mime: (s.file && mimeOf(s.file)) || 'audio/mpeg',
  }
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')

/** Undo the JSON-string escaping of the Next.js payload. */
function unescapeJs(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
}

/** Title, artist and lyrics from a Suno song page (its meta tags and the Next.js payload). */
export function parseSunoPage(html: string): {
  id: string | null
  title: string | null
  artist: string | null
  lyrics: string | null
  audioUrl: string | null
  /** The cover the page shows (og:image): custom artwork has its own image id. */
  image: string | null
} {
  // the song's own link names its id (the first id on the page may be the cover's)
  const own = /\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(html)
  const id = (own?.[1] ?? UUID.exec(html)?.[0])?.toLowerCase() ?? null
  const image = (/<meta\s+property="og:image"\s+content="([^"]+)"/i.exec(html) ?? /<meta\s+content="([^"]+)"\s+property="og:image"/i.exec(html))?.[1] ?? null
  const audioUrl = id ? (new RegExp(`https://[a-z0-9-]+\\.cloudfront\\.net/1/clip/${id}\\.m4a`, 'i').exec(html)?.[0] ?? null) : null
  let title = (/<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(html) ?? /<meta\s+content="([^"]+)"\s+property="og:title"/i.exec(html))?.[1] ?? null
  let artist: string | null = null
  const tag = /<title>([^<]+)<\/title>/i.exec(html)?.[1]
  if (tag) {
    const parts = tag.replace(/\s*\|\s*Suno\s*$/, '').split(' by ')
    if (parts.length >= 2) {
      artist = parts.slice(1).join(' by ').trim()
      if (!title || /^\*+$/.test(title)) title = parts[0].trim()
    }
  }
  // the payload arrives as self.__next_f.push([1,"..."]) chunks; lyrics start at a section tag
  const push = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g
  let stream = ''
  let m: RegExpExecArray | null
  while ((m = push.exec(html)) !== null) stream += unescapeJs(m[1])
  let lyrics: string | null = null
  const first = ['[Intro', '[Verse', '[Chorus', '[Hook', '[Bridge', '[Outro', '[Pre-Chorus']
    .map((k) => stream.indexOf(k))
    .filter((i) => i >= 0)
    .sort((x, y) => x - y)[0]
  if (first !== undefined) {
    // a text row "<id>:T<hex length>," right before the lyrics states their length in UTF-8 bytes
    const head = /\w+:T([0-9a-f]+),$/.exec(stream.substring(Math.max(0, first - 32), first))
    if (head) {
      const bytes = new TextEncoder().encode(stream.substring(first))
      const text = new TextDecoder().decode(bytes.subarray(0, parseInt(head[1], 16)))
      return { id, title: title ? decodeEntities(title.trim()) : null, artist: artist ? decodeEntities(artist) : null, lyrics: text.replace(/\*\*/g, '').trim() || null, audioUrl, image }
    }
    let start = first
    while (start > 0 && stream[start - 1] !== ',' && stream[start - 1] !== '"') start--
    // otherwise the text ends at the next payload row ("\n<hex>:") or a closing quote
    const rest = stream.substring(start)
    const endRow = rest.search(/\n[0-9a-f]+:[A-Z["{]/)
    const endQuote = rest.indexOf('"')
    const ends = [endRow, endQuote].filter((e) => e > 0)
    const end = ends.length ? Math.min(...ends) : rest.length
    lyrics = rest.substring(0, end).replace(/\*\*/g, '').trim() || null
  }
  return { id, title: title ? decodeEntities(title.trim()) : null, artist: artist ? decodeEntities(artist) : null, lyrics, audioUrl, image }
}

export type SortMode = 'added' | 'newest' | 'oldest' | 'title'

/** Track keys in the chosen order (unknown dates go last). */
export function sortTracks(tracks: Track[], mode: SortMode): string[] {
  const list = tracks.slice()
  const date = (t: Track) => t.createdAt ?? null
  if (mode === 'title') list.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }))
  else if (mode === 'newest' || mode === 'oldest') {
    const dir = mode === 'newest' ? -1 : 1
    list.sort((a, b) => {
      const x = date(a)
      const y = date(b)
      if (x === null && y === null) return 0
      if (x === null) return 1
      if (y === null) return -1
      return (x - y) * dir
    })
  }
  return list.map((t) => t.key)
}

/** "Aug 15, 2026" (or '' when unknown). */
export function formatDate(ms: number | null | undefined): string {
  if (!ms) return ''
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
