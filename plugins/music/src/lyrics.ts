/**
 * Lyrics: Suno-style text (`[Verse 1]` section headers, no timing) or LRC (`[01:23.45]` per line).
 * Untimed lyrics get estimated line times spread over the track, so the view can follow along
 * roughly; the UI says when timing is only estimated.
 */
export interface LyricLine {
  text: string
  /** Seconds; `null` for headers and blank lines. */
  time: number | null
  /** Section header line (`[Chorus]`). */
  header: boolean
  /** Start of each word (split on whitespace), when the timings came word by word (Suno). */
  words?: number[]
}
export interface Lyrics {
  lines: LyricLine[]
  /** True when the times come from the file (LRC), false when estimated. */
  timed: boolean
}

const LRC_STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g
const LRC_META = /^\[(ti|ar|al|au|by|offset|length|re|ve|tool|#)\s*:.*\]$/i
const HEADER = /^\[([^\]]+)\]$/

function stampSeconds(m: string, s: string): number {
  return Number(m) * 60 + Number(s.replace(':', '.'))
}

export function parseLyrics(raw: string | null | undefined): Lyrics {
  const text = (raw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { lines: [], timed: false }
  const src = text.split('\n')
  const timed = src.some((l) => /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(l))
  if (timed) {
    const out: LyricLine[] = []
    for (const l of src) {
      const line = l.trim()
      if (LRC_META.test(line)) continue
      const stamps = [...line.matchAll(LRC_STAMP)]
      const body = line.replace(LRC_STAMP, '').trim()
      if (stamps.length === 0) {
        if (HEADER.test(body)) out.push({ text: body.slice(1, -1), time: null, header: true })
        else if (body) out.push({ text: body, time: null, header: false })
        continue
      }
      for (const st of stamps) out.push({ text: body, time: stampSeconds(st[1], st[2]), header: false })
    }
    // Lines with several stamps repeat (choruses): order everything timed by time, keep headers in place.
    const timedLines = out.filter((l) => l.time !== null).sort((a, b) => a.time! - b.time!)
    let i = 0
    return { lines: out.map((l) => (l.time === null ? l : timedLines[i++])), timed: true }
  }
  const lines: LyricLine[] = src.map((l) => {
    const line = l.trim()
    const h = HEADER.exec(line)
    return h ? { text: h[1], time: null, header: true } : { text: line, time: null, header: false }
  })
  return { lines, timed: false }
}

/**
 * Line times for untimed lyrics: sung lines share the track (after a short lead-in, before a short
 * tail) by length, with a pause at every section change. Rough by nature.
 */
export function estimateTimes(lyrics: Lyrics, duration: number): Lyrics {
  if (lyrics.timed || !(duration > 0)) return lyrics
  const sung = lyrics.lines.filter((l) => !l.header && l.text)
  if (sung.length === 0) return lyrics
  const SECTION_GAP = 6 // weight of a section change, in characters
  const weights: number[] = []
  let pendingGap = 0
  for (const l of lyrics.lines) {
    if (l.header) pendingGap += SECTION_GAP
    else if (l.text) {
      weights.push(pendingGap + Math.max(8, l.text.length))
      pendingGap = 0
    }
  }
  const total = weights.reduce((a, b) => a + b, 0)
  // Suno songs usually start singing within a few seconds; a late start made every line lag.
  const start = Math.min(8, duration * 0.035)
  const span = duration * 0.94 - start
  let acc = 0
  let k = 0
  const lines = lyrics.lines.map((l) => {
    if (l.header || !l.text) return l
    const t = start + (acc / total) * span + (weights[k] - Math.max(8, l.text.length)) / total * span
    acc += weights[k++]
    return { ...l, time: t }
  })
  return { lines, timed: false }
}

/**
 * Highlight lines this much before their estimated start: a line should light up as it begins,
 * and estimates err late (sung lines are shorter than instrumental gaps suggest).
 */
export const ESTIMATE_LEAD = 1.2

/** Index of the line being sung at `t` (the last timed line at or before it), or -1. */
export function activeLine(lyrics: Lyrics, t: number): number {
  let best = -1
  let bestTime = -Infinity
  lyrics.lines.forEach((l, i) => {
    if (l.time !== null && l.time <= t && l.time >= bestTime) {
      best = i
      bestTime = l.time
    }
  })
  return best
}

/** Lyrics with Suno's word timings applied (when they match these lyrics line for line). */
export function applySync(lyrics: Lyrics, sync: { lines: (number | null)[]; words: (number[] | null)[] } | undefined): Lyrics | null {
  if (!sync || sync.lines.length !== lyrics.lines.length) return null
  return {
    timed: true,
    lines: lyrics.lines.map((l, i) => (l.header || !l.text ? l : { ...l, time: sync.lines[i], words: sync.words[i] ?? undefined })),
  }
}
