/**
 * Diff helpers: line numbers from hunks, Edit / MultiEdit inputs as hunks, highlighted diff lines.
 * Pure and DOM-free (unit-tested in `test/rendering.test.ts`).
 */
import type { DiffHunk } from '../parse'

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'meta'
  /** The line without its +/-/space prefix. */
  text: string
  /** Line numbers in the old / new file (null when unknown or not on that side). */
  old: number | null
  new: number | null
}

/** Lines of one hunk with old/new line numbers. Hunks starting at 0 (no position known) get none. */
export function numberHunk(h: DiffHunk): DiffLine[] {
  const known = h.oldStart > 0 || h.newStart > 0
  let o = h.oldStart
  let n = h.newStart
  const out: DiffLine[] = []
  for (const raw of h.lines) {
    const p = raw[0]
    const text = raw.slice(1)
    if (p === '\\') out.push({ kind: 'meta', text: raw, old: null, new: null })
    else if (p === '+') out.push({ kind: 'add', text, old: null, new: known ? n++ : null })
    else if (p === '-') out.push({ kind: 'del', text, old: known ? o++ : null, new: null })
    else out.push({ kind: 'ctx', text: p === ' ' ? text : raw, old: known ? o++ : null, new: known ? n++ : null })
  }
  return out
}

/** Counts of added / removed lines. */
export function diffStats(hunks: DiffHunk[]): { added: number; removed: number; lines: number } {
  let added = 0
  let removed = 0
  let lines = 0
  for (const h of hunks)
    for (const l of h.lines) {
      lines++
      if (l[0] === '+') added++
      else if (l[0] === '-') removed++
    }
  return { added, removed, lines }
}

const toLines = (s: string, p: string) => s.split('\n').map((l) => p + l)

/**
 * Before the result (with its structured patch) arrives: an Edit's or MultiEdit's old/new strings
 * as unnumbered hunks (one per edit); a Write's content as added lines.
 */
export function inputHunks(name: string, input: Record<string, unknown>): DiffHunk[] | null {
  if (name === 'Edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string')
    return [{ oldStart: 0, newStart: 0, lines: [...toLines(input.old_string, '-'), ...toLines(input.new_string, '+')] }]
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const hunks: DiffHunk[] = []
    for (const e of input.edits) {
      if (typeof e !== 'object' || e === null) continue
      const { old_string, new_string } = e as Record<string, unknown>
      if (typeof old_string !== 'string' || typeof new_string !== 'string') continue
      hunks.push({ oldStart: 0, newStart: 0, lines: [...toLines(old_string, '-'), ...toLines(new_string, '+')] })
    }
    return hunks.length ? hunks : null
  }
  if (name === 'Write' && typeof input.content === 'string') return [{ oldStart: 0, newStart: 1, lines: toLines(input.content, '+') }]
  return null
}

/**
 * Highlighted HTML per line of a hunk. The old side (context + removed lines) and the new side
 * (context + added lines) are highlighted as whole texts, so multi-line strings and comments keep
 * their colors; `hl` turns text into one HTML string per line (`highlightLines`).
 */
export function highlightHunk(lines: DiffLine[], hl: (code: string) => string[]): string[] {
  const oldIdx: number[] = []
  const newIdx: number[] = []
  const oldText: string[] = []
  const newText: string[] = []
  lines.forEach((l, i) => {
    if (l.kind === 'del' || l.kind === 'ctx') {
      oldIdx.push(i)
      oldText.push(l.text)
    }
    if (l.kind === 'add' || l.kind === 'ctx') {
      newIdx.push(i)
      newText.push(l.text)
    }
  })
  const out: string[] = lines.map((l) => l.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
  const newHtml = newText.length ? hl(newText.join('\n')) : []
  const oldHtml = oldText.length ? hl(oldText.join('\n')) : []
  newIdx.forEach((i, k) => (out[i] = newHtml[k] ?? ''))
  oldIdx.forEach((i, k) => {
    if (lines[i].kind === 'del') out[i] = oldHtml[k] ?? ''
  })
  return out
}

/** `path` relative to `cwd` when inside it (separators normalized to `/`). */
export function relPath(path: string, cwd?: string): string {
  const s = path.replace(/\\/g, '/')
  const base = (cwd ?? '').replace(/\\/g, '/').replace(/\/$/, '')
  return base && s.toLowerCase().startsWith(base.toLowerCase() + '/') ? s.slice(base.length + 1) : s
}
