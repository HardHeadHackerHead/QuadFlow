// Records that `npm run check` passed on a commit, so a release on that same commit skips it.
//
// Written only when the tree was clean (no changes, no untracked files) for the whole run, so the
// record says exactly "this commit passed". Kept in target/ (gitignored, machine-local).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RECORD = join(ROOT, 'target', '.quadflow-check-passed.json')
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

/** HEAD's sha when the working tree is clean, else null. */
export function cleanHead() {
  try {
    return git(['status', '--porcelain']) === '' ? git(['rev-parse', 'HEAD']) : null
  } catch {
    return null
  }
}

export function recordPass({ head, startedAt }) {
  mkdirSync(dirname(RECORD), { recursive: true })
  writeFileSync(RECORD, JSON.stringify({ head, startedAt, finishedAt: Date.now() }, null, 2) + '\n')
}

/** The record when it is for the current (clean) HEAD, else null. */
export function passForHead() {
  const head = cleanHead()
  if (!head || !existsSync(RECORD)) return null
  try {
    const r = JSON.parse(readFileSync(RECORD, 'utf8'))
    return r.head === head ? r : null
  } catch {
    return null
  }
}

/** True when dist/ was built by the recorded check run (not rebuilt or changed since). */
export function distFromPass(pass) {
  const index = join(ROOT, 'dist', 'index.html')
  if (!pass || !existsSync(index)) return false
  const t = statSync(index).mtimeMs
  return t >= pass.startedAt && t <= pass.finishedAt
}
