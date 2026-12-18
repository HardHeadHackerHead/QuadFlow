/**
 * Matching Suno's word timings (`aligned_lyrics`) to the lyric lines. Pure, so it is tested
 * directly. Suno sings what the lyrics say, but ad-libs may be skipped, section tags may appear
 * in the word stream, and punctuation differs; the matcher walks both in order and tolerates that.
 */

export interface AlignedWord {
  word: string
  start_s: number
  end_s: number
  success?: boolean
  p_align?: number
}

/** Times for the lines of `parseLyrics(raw).lines`, index for index. */
export interface LineSync {
  /** Start of each line in seconds; null for headers and blank lines. */
  lines: (number | null)[]
  /** Start of each word of each line (split on whitespace); null for headers and blank lines. */
  words: (number[] | null)[]
}

export const normWord = (w: string) =>
  w
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '')

/** The sung words of a line, as matching keys (empty ones dropped). */
export function lineTokens(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

/** Suno's word stream as (key, time) pairs, without section tags. */
function stream(aligned: AlignedWord[]): { n: string; t: number }[] {
  const out: { n: string; t: number }[] = []
  let depth = 0
  for (const a of aligned) {
    for (const piece of a.word.split(/\s+/)) {
      if (!piece) continue
      if (piece.includes('[')) depth++
      const inTag = depth > 0
      if (piece.includes(']')) depth = Math.max(0, depth - 1)
      if (inTag) continue
      const n = normWord(piece)
      if (n) out.push({ n, t: a.start_s })
    }
  }
  return out
}

const same = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

/**
 * Align `raw` lyrics (the text the Lyrics tab shows) to Suno's words. `rawLines` must be the
 * lines as split by the lyrics parser (one entry per line, headers included).
 */
export function alignLines(rawLines: { text: string; header: boolean }[], aligned: AlignedWord[]): LineSync {
  const S = stream(aligned)
  const lines: (number | null)[] = rawLines.map(() => null)
  const words: (number[] | null)[] = rawLines.map(() => null)
  const wordRaw: (number | null)[][] = rawLines.map(() => [])
  let p = 0
  const WINDOW = 14
  rawLines.forEach((l, i) => {
    if (l.header || !l.text) return
    const toks = lineTokens(l.text).map(normWord)
    const times: (number | null)[] = []
    for (const tok of toks) {
      if (!tok) {
        times.push(null)
        continue
      }
      let found = -1
      for (let j = p; j < Math.min(S.length, p + WINDOW); j++) {
        if (same(S[j].n, tok)) {
          found = j
          break
        }
      }
      if (found >= 0) {
        times.push(S[found].t)
        p = found + 1
      } else times.push(null)
    }
    wordRaw[i] = times
    lines[i] = times.find((t) => t !== null) ?? null
  })
  // lines nobody sang (or that did not match): place them between their neighbours
  const sung = lines.map((t, i) => (t !== null ? i : -1)).filter((i) => i >= 0)
  rawLines.forEach((l, i) => {
    if (l.header || !l.text || lines[i] !== null) return
    const prev = [...sung].reverse().find((k) => k < i)
    const next = sung.find((k) => k > i)
    if (prev !== undefined && next !== undefined) lines[i] = lines[prev]! + ((lines[next]! - lines[prev]!) * (i - prev)) / (next - prev)
    else if (prev !== undefined) lines[i] = lines[prev]! + 2 * (i - prev)
    else if (next !== undefined) lines[i] = Math.max(0, lines[next]! - 2 * (next - i))
  })
  // keep line starts in order
  let last = -Infinity
  rawLines.forEach((_, i) => {
    if (lines[i] === null) return
    if (lines[i]! < last) lines[i] = last
    last = lines[i]!
  })
  // word times: fill the gaps inside each line
  rawLines.forEach((l, i) => {
    if (l.header || !l.text || lines[i] === null) return
    const w = wordRaw[i]
    const nextLine = lines.slice(i + 1).find((t) => t !== null) ?? lines[i]! + 3
    const out: number[] = []
    for (let k = 0; k < w.length; k++) {
      if (w[k] !== null) {
        out.push(w[k]!)
        continue
      }
      const prevT = k > 0 ? out[k - 1] : lines[i]!
      let nk = k + 1
      while (nk < w.length && w[nk] === null) nk++
      const nextT = nk < w.length ? w[nk]! : nextLine
      out.push(prevT + (nextT - prevT) / (nk - k + 1))
    }
    words[i] = out.map((t, k) => Math.max(t, k ? out[k - 1] : lines[i]!))
  })
  return { lines, words }
}

/** How many sung lines got a real (matched) time: a quality signal shown after a sync. */
export function matchedShare(rawLines: { text: string; header: boolean }[], aligned: AlignedWord[]): number {
  const S = new Set(stream(aligned).map((s) => s.n))
  let sungLines = 0
  let hit = 0
  for (const l of rawLines) {
    if (l.header || !l.text) continue
    sungLines++
    const toks = lineTokens(l.text).map(normWord).filter(Boolean)
    if (toks.length && toks.filter((t) => S.has(t)).length / toks.length >= 0.5) hit++
  }
  return sungLines ? hit / sungLines : 0
}
