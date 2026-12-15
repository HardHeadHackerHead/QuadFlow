/**
 * The project's files for the `@` menu: a breadth-first walk with `fs.list` over the `project`
 * scope (`fs:read:project`), skipping build output, dependencies and plain-name `.gitignore`
 * entries (`mentions.ts`). Capped in size and time; cached per project root and refreshed after a
 * while. Paths are project-relative and `/`-separated; folders end with `/`.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { gitignoreDirs, skipDir } from './mentions'

const MAX_ENTRIES = 25_000
const MAX_DEPTH = 14
const MAX_MS = 5000
const TTL_MS = 2 * 60_000
const PARALLEL = 8

export interface FileIndex {
  paths: string[]
  /** The walk stopped early (too many files or too slow). */
  partial: boolean
}

const cache = new Map<string, { at: number; index: Promise<FileIndex> }>()

async function walk(ctx: PluginContext): Promise<FileIndex> {
  let ignore: ReturnType<typeof gitignoreDirs> | undefined
  try {
    ignore = gitignoreDirs(await ctx.fs.readText('.gitignore', 'project'))
  } catch {
    ignore = undefined
  }
  const started = Date.now()
  const paths: string[] = []
  let partial = false
  let queue: { dir: string; depth: number }[] = [{ dir: '', depth: 0 }]
  while (queue.length) {
    if (paths.length >= MAX_ENTRIES || Date.now() - started > MAX_MS) {
      partial = true
      break
    }
    const batch = queue.slice(0, PARALLEL)
    queue = queue.slice(PARALLEL)
    const lists = await Promise.all(
      batch.map(async (b) => {
        try {
          return { ...b, entries: await ctx.fs.list(b.dir, 'project') }
        } catch {
          return { ...b, entries: [] }
        }
      }),
    )
    for (const { dir, depth, entries } of lists) {
      const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name))
      for (const e of sorted) {
        const rel = dir ? `${dir}/${e.name}` : e.name
        if (e.kind === 'dir') {
          if (skipDir(e.name, dir, ignore)) continue
          paths.push(`${rel}/`)
          if (depth + 1 < MAX_DEPTH) queue.push({ dir: rel, depth: depth + 1 })
        } else paths.push(rel)
      }
    }
  }
  return { paths, partial }
}

/** The file index of the open project (null without one). */
export function projectFiles(ctx: PluginContext): Promise<FileIndex> | null {
  const root = ctx.project.current()?.root
  if (!root) return null
  const hit = cache.get(root)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.index
  const index = walk(ctx)
  cache.set(root, { at: Date.now(), index })
  return index
}
