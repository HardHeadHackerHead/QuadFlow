/**
 * `quadflow show snapshot`: arguments and output (pure; the rendering is sidecar/snapshot.ts).
 * Unit-tested in `test/show-lint.test.ts`.
 */
import { fileStem, isRenderId } from './detect.ts'
import type { LintWarning } from './lint.ts'

export interface SnapshotArgs {
  /** A render id, or a page file (relative to the cwd). */
  target: string
  isId: boolean
  out: string | null
  width: number
  theme: 'dark' | 'light' | null
  scale: number
  /** Capture the whole page (up to 8000 px), not only the 1600 px the chat shows at once. */
  full: boolean
}
export type SnapshotArgsResult = { ok: true; args: SnapshotArgs } | { ok: false; help: true } | { ok: false; help: false; error: string }

export const SNAPSHOT_USAGE = `Usage: quadflow show snapshot <id | file.html> [--out <file.png>] [--width <px>] [--theme dark|light] [--scale <1-3>] [--full] [--json]

Render a page exactly as Agent Chat shows it (same frame, theme and components) and write a PNG
to look at: a page shown before (its id), or a file you have not shown yet. Prints the PNG's path
and the problems found while rendering (content wider than the frame, broken components, script
errors). Needs Microsoft Edge or Google Chrome (headless; no window opens).

  --width   the frame width in CSS px (default 720; the chat column is about 400-1000)
  --theme   dark or light (default: the chat's current mode)
  --scale   device pixel ratio of the PNG (default 1)
  --full    the whole page; default: the first 1600 px, as tall as the chat shows it
`

export const DEFAULT_SNAPSHOT_WIDTH = 720
export const MAX_FRAME_HEIGHT = 1600
export const MAX_FULL_HEIGHT = 8000

export function parseSnapshotArgs(argv: string[]): SnapshotArgsResult {
  let target: string | null = null
  const a: Omit<SnapshotArgs, 'target' | 'isId'> = { out: null, width: DEFAULT_SNAPSHOT_WIDTH, theme: null, scale: 1, full: false }
  const value = (i: number, name: string): string | { error: string } => {
    const v = argv[i]
    return v === undefined || v.startsWith('--') ? { error: `${name} needs a value` } : v
  }
  for (let i = 0; i < argv.length; i++) {
    let k = argv[i]
    let v: string | { error: string } | undefined
    if (k === '-h' || k === '--help') return { ok: false, help: true }
    const eq = k.indexOf('=')
    if (k.startsWith('--') && eq > 0) {
      v = k.slice(eq + 1)
      k = k.slice(0, eq)
    }
    const take = () => (v !== undefined ? v : value(++i, k))
    if (k === '--out' || k === '-o') {
      const x = take()
      if (typeof x !== 'string') return { ok: false, help: false, error: x.error }
      a.out = x
    } else if (k === '--width' || k === '-w') {
      const x = take()
      if (typeof x !== 'string') return { ok: false, help: false, error: x.error }
      const n = Number(x)
      if (!Number.isInteger(n) || n < 240 || n > 2400) return { ok: false, help: false, error: '--width must be a whole number of px between 240 and 2400' }
      a.width = n
    } else if (k === '--theme') {
      const x = take()
      if (x !== 'dark' && x !== 'light') return { ok: false, help: false, error: '--theme must be dark or light' }
      a.theme = x
    } else if (k === '--scale') {
      const x = take()
      const n = typeof x === 'string' ? Number(x) : NaN
      if (!(n >= 1 && n <= 3)) return { ok: false, help: false, error: '--scale must be between 1 and 3' }
      a.scale = n
    } else if (k === '--full') a.full = true
    else if (k.startsWith('-') && k.length > 1) return { ok: false, help: false, error: `unknown option ${k}` }
    else if (target === null) target = k
    else return { ok: false, help: false, error: 'one page at a time' }
  }
  if (target === null) return { ok: false, help: false, error: 'missing <id> or <file.html>' }
  return { ok: true, args: { ...a, target, isId: isRenderId(target) && !/\.html?$/i.test(target) } }
}

/** The PNG's default name: `<page>-<theme>-<width>.png`. */
export function snapshotName(target: string, theme: string, width: number): string {
  const stem = (isRenderId(target) ? target : fileStem(target)).replace(/[^\w.-]+/g, '-').slice(0, 80) || 'page'
  return `${stem}-${theme}-${width}.png`
}

export interface SnapshotReport {
  file: string
  title: string
  source: string
  id: string | null
  theme: 'dark' | 'light'
  width: number
  height: number
  contentHeight: number
  warnings: LintWarning[]
}

export function formatSnapshotReport(r: SnapshotReport, formatWarnings: (w: LintWarning[]) => string): string {
  const lines = [`Snapshot: ${r.file}`, `Page: ${r.title} — ${r.width} × ${r.height} px, ${r.theme}${r.contentHeight > r.height ? ` (the page is ${r.contentHeight} px tall; the chat shows ${MAX_FRAME_HEIGHT} px and scrolls)` : ''}`]
  lines.push(r.warnings.length ? formatWarnings(r.warnings) : 'No problems found.')
  return lines.join('\n')
}
