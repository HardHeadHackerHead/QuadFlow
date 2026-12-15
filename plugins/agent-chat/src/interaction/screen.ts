/**
 * A tiny terminal screen model: replays the tail of a terminal's raw output (`terminals.onData` /
 * `readBuffer`) and returns the text lines it leaves on screen.
 *
 * Why not just strip ANSI codes: TUIs such as Claude Code redraw their live region in place
 * (cursor up, erase line, rewrite), and on Windows ConPTY repaints with absolute cursor positions
 * and cursor-forward instead of spaces. Stripped, the raw stream is every frame ever drawn glued
 * together; replayed, it is what the user sees now — so a permission prompt that was answered is
 * gone, and one that is waiting is on the last lines.
 *
 * Deliberately small: cursor movement (CUU/CUD/CUF/CUB/CHA/CUP/VPA, CR, LF, BS, TAB, RI, save /
 * restore), erase (EL, ED, ECH) and printing. Everything else (colours, modes, OSC, …) is skipped.
 * No wrapping unless `cols` is given; wide characters count as one cell. Pure (unit-tested).
 */

export interface ScreenOptions {
  /**
   * Viewport height: absolute positioning (CUP) is relative to the viewport, and a line feed on its
   * last row scrolls. Default: the highest row the output positions the cursor on (ConPTY repaints
   * with absolute positions, so that is the terminal's height once the screen is full), or
   * unbounded when it never positions absolutely (relative redraws, as on Unix PTYs).
   */
  rows?: number
  /** Wrap at this width. Default: no wrapping. */
  cols?: number
}

export function renderScreen(raw: string, o: ScreenOptions = {}): string[] {
  const rows = Math.max(1, o.rows ?? inferRows(raw))
  const cols = o.cols && o.cols > 0 ? o.cols : Infinity
  const lines: string[][] = [[]]
  let top = 0 // index of the viewport's first line
  let row = 0
  let col = 0
  let saved: [number, number] = [0, 0]

  const line = (r: number) => {
    while (lines.length <= r) lines.push([])
    return lines[r]
  }
  const lineFeed = () => {
    row++
    line(row)
    if (row - top >= rows) top = row - rows + 1
  }
  const put = (ch: string) => {
    if (col >= cols) {
      col = 0
      lineFeed()
    }
    const l = line(row)
    while (l.length < col) l.push(' ')
    l[col] = ch
    col++
  }
  const clampRow = (r: number) => Math.max(top, Math.min(r, top + rows - 1))

  const chars = Array.from(raw)
  const n = chars.length
  let i = 0
  while (i < n) {
    const ch = chars[i]
    if (ch === '\x1b') {
      const next = chars[i + 1]
      if (next === '[') {
        // CSI: parameter bytes, intermediate bytes, one final byte.
        let j = i + 2
        let params = ''
        while (j < n && /[0-9;:<=>?]/.test(chars[j])) params += chars[j++]
        while (j < n && /[ -/]/.test(chars[j])) j++
        const final = chars[j]
        i = j + 1
        if (final === undefined) break
        if (params.startsWith('?') || params.startsWith('>') || params.startsWith('<') || params.startsWith('=')) continue
        const ps = params.split(/[;:]/).map((s) => (s === '' ? NaN : Number(s)))
        const p1 = Number.isFinite(ps[0]) ? ps[0] : 0
        const count = Math.max(1, p1)
        switch (final) {
          case 'A':
            row = Math.max(top, row - count)
            break
          case 'B':
            row = clampRow(row + count)
            line(row)
            break
          case 'C':
            col += count
            break
          case 'D':
            col = Math.max(0, col - count)
            break
          case 'E':
            row = clampRow(row + count)
            line(row)
            col = 0
            break
          case 'F':
            row = Math.max(top, row - count)
            col = 0
            break
          case 'G':
          case '`':
            col = count - 1
            break
          case 'd':
            row = clampRow(top + count - 1)
            line(row)
            break
          case 'H':
          case 'f': {
            const r = Number.isFinite(ps[0]) && ps[0] > 0 ? ps[0] : 1
            const c = Number.isFinite(ps[1]) && ps[1] > 0 ? ps[1] : 1
            row = clampRow(top + r - 1)
            line(row)
            col = c - 1
            break
          }
          case 'K': {
            const l = line(row)
            if (p1 === 0) l.length = Math.min(l.length, col)
            else if (p1 === 1) for (let k = 0; k <= col && k < l.length; k++) l[k] = ' '
            else l.length = 0
            break
          }
          case 'J':
            if (p1 === 0) {
              line(row).length = Math.min(line(row).length, col)
              lines.length = row + 1
            } else if (p1 === 1) {
              for (let r = top; r < row; r++) line(r).length = 0
              const l = line(row)
              for (let k = 0; k <= col && k < l.length; k++) l[k] = ' '
            } else {
              // Erase the viewport (2) or everything (3): start over.
              for (let r = p1 === 3 ? 0 : top; r < lines.length; r++) lines[r] = []
            }
            break
          case 'X': {
            const l = line(row)
            for (let k = col; k < col + count && k < l.length; k++) l[k] = ' '
            break
          }
          case 'P': {
            const l = line(row)
            if (col < l.length) l.splice(col, count)
            break
          }
          case 's':
            saved = [row, col]
            break
          case 'u':
            ;[row, col] = saved
            row = clampRow(row)
            break
          default:
            break // SGR and the rest: no effect on the text
        }
        continue
      }
      if (next === ']' || next === 'P' || next === '_' || next === '^') {
        // OSC / DCS / APC / PM: up to BEL or ST (ESC \).
        let j = i + 2
        while (j < n && chars[j] !== '\x07' && !(chars[j] === '\x1b' && chars[j + 1] === '\\')) j++
        i = chars[j] === '\x07' ? j + 1 : j + 2
        continue
      }
      if (next === '7') saved = [row, col]
      else if (next === '8') {
        ;[row, col] = saved
        row = clampRow(row)
      } else if (next === 'M') row = Math.max(0, row - 1)
      else if (next === 'D') lineFeed()
      else if (next === 'E') {
        lineFeed()
        col = 0
      } else if (next === '(' || next === ')' || next === '#' || next === '%') {
        i += 3 // charset designation: ESC ( B
        continue
      }
      i += 2
      continue
    }
    i++
    if (ch === '\r') col = 0
    else if (ch === '\n' || ch === '\v' || ch === '\f') {
      // PTYs translate LF to CRLF (ONLCR); treat a bare LF the same way.
      lineFeed()
      col = 0
    } else if (ch === '\b') col = Math.max(0, col - 1)
    else if (ch === '\t') col = (Math.floor(col / 8) + 1) * 8
    else if (ch < ' ' || ch === '\x7f') continue
    else put(ch)
  }
  // Drop trailing empty lines.
  const out = lines.map((l) => l.join('').replace(/\s+$/, ''))
  while (out.length && out[out.length - 1] === '') out.pop()
  return out
}

/** The highest row a CUP / VPA sequence in `raw` addresses (see {@link ScreenOptions.rows}). */
export function inferRows(raw: string): number {
  let max = 0
  const cup = new RegExp('\\x1b\\[(\\d+)(?:;\\d*)?[Hfd]', 'g')
  for (const m of raw.matchAll(cup)) max = Math.max(max, Number(m[1]))
  return max > 0 ? max : 100000
}

/** Remove ANSI escape sequences (for display of short snippets). */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;:<=>?]*[ -/]*[@-~]|\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '')
}
