// Records that `npm run check` passed on a tree of files, so a release of those exact files skips it.
//
// The record holds the git tree hash of the working tree (tracked + untracked, minus ignored), as it
// was at the start AND at the end of the run. A check may run on uncommitted work: once exactly
// those files are committed, `HEAD^{tree}` equals the recorded tree and the release skips its
// check. Any later edit, or an untracked file, gives a different tree. Kept in target/
// (gitignored, machine-local).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RECORD = join(ROOT, 'target', '.quadflow-check-passed.json')
const git = (args, env) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim()

/** Tree hash of the working tree (tracked and untracked files, .gitignore respected), or null. */
export function workingTree() {
  const index = join(tmpdir(), `quadflow-check-index-${process.pid}`)
  try {
    // A copy of the real index (the staging area is never touched). A copy, not `read-tree HEAD`,
    // so per-file flags carry over: skip-worktree files (e.g. a CLAUDE.md with a machine-local
    // managed region) count as committed, as they do for `git status`.
    copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index']), index)
    git(['add', '-A'], { GIT_INDEX_FILE: index })
    return git(['write-tree'], { GIT_INDEX_FILE: index })
  } catch {
    return null
  } finally {
    rmSync(index, { force: true })
  }
}

export function recordPass({ tree, startedAt }) {
  mkdirSync(dirname(RECORD), { recursive: true })
  writeFileSync(RECORD, JSON.stringify({ tree, startedAt, finishedAt: Date.now() }, null, 2) + '\n')
}

/** The record when HEAD's tree is the recorded one and nothing is uncommitted, else null. */
export function passForHead() {
  if (!existsSync(RECORD)) return null
  try {
    if (git(['status', '--porcelain']) !== '') return null
    const r = JSON.parse(readFileSync(RECORD, 'utf8'))
    return r.tree && r.tree === git(['rev-parse', 'HEAD^{tree}']) ? { ...r, head: git(['rev-parse', 'HEAD']) } : null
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
