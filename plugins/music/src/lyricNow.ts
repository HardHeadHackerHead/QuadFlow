/** The lyric line being sung now (and the next one), for visualizers. Same clock as the Lyrics tab. */
import { useMemo } from 'react'
import { ESTIMATE_LEAD, activeLine, applySync, estimateTimes, parseLyrics, type Lyrics } from './lyrics'
import { usePlayer, type PlayerState } from './player'

let cacheKey = ''
let cached: Lyrics = { lines: [], timed: false }

function lyricsOf(s: PlayerState): Lyrics {
  const t = s.tracks.find((x) => x.key === s.current)
  const raw = t ? s.localLyrics[t.key] ?? t.lyrics : null
  const sync = t ? s.synced[t.key] : undefined
  const key = `${t?.key}|${s.duration}|${raw?.length ?? 0}|${sync ? 'sync' : ''}`
  if (key !== cacheKey) {
    cacheKey = key
    const parsed = parseLyrics(raw)
    cached = applySync(parsed, sync) ?? estimateTimes(parsed, s.duration)
  }
  return cached
}

export interface LyricNow {
  line: string
  next: string
  title: string
  /** 0…1 through the current line. */
  progress: number
}

export function lyricNow(s: PlayerState = usePlayer.getState()): LyricNow {
  const t = s.tracks.find((x) => x.key === s.current)
  const lyr = lyricsOf(s)
  const clock = s.time + (t ? s.lyricOffsets[t.key] ?? 0 : 0) + (lyr.timed ? 0 : ESTIMATE_LEAD)
  const i = activeLine(lyr, clock)
  let next = ''
  let nextTime: number | null = null
  for (let j = i + 1; j < lyr.lines.length; j++) {
    const l = lyr.lines[j]
    if (!l.header && l.text) {
      if (nextTime === null) nextTime = l.time
      if (l.text !== lyr.lines[i]?.text) {
        next = l.text
        break
      }
    }
  }
  const start = i >= 0 ? lyr.lines[i].time ?? clock : clock
  const end = nextTime ?? start + 4
  const words = i >= 0 ? lyr.lines[i].words : undefined
  const progress =
    i < 0 ? 0 : words?.length ? words.filter((w) => w <= clock).length / words.length : Math.max(0, Math.min(1, (clock - start) / Math.max(0.5, end - start)))
  return { line: i >= 0 ? lyr.lines[i].text : '', next, title: t?.title ?? '', progress }
}

/** Re-renders when the line changes. */
export function useLyricNow(): LyricNow {
  const line = usePlayer((s) => lyricNow(s).line)
  const next = usePlayer((s) => lyricNow(s).next)
  const title = usePlayer((s) => s.tracks.find((x) => x.key === s.current)?.title ?? '')
  return useMemo(() => ({ line, next, title, progress: 0 }), [line, next, title])
}
