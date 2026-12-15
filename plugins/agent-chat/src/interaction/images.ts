/**
 * Store images attached in the composer where the agent can read them, and return their absolute
 * paths (see `paths.ts` for how the path is rebuilt).
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { DATA_DIRS, IMAGE_DIR, IMAGE_MAX_AGE_MS, homeFrom, imageAbs, imageName, imageRel, relToHome } from './paths'

export interface PendingImage {
  id: string
  name: string
  mime: string
  bytes: Uint8Array
  /** Object URL for the thumbnail (revoke when removed). */
  url: string
  /** Already on disk (picked with the + button): sent by this absolute path, not copied. */
  path?: string
}

const SCOPE = 'projectPluginLocal' as const

/** Per project root: the data dir name the host uses (`.quadflow` / `.quadflow-dev`). */
const dataDirCache = new Map<string, string>()

/** The user's home folder, derived from the session file of the terminal's agent. */
async function homeDir(ctx: PluginContext, terminalId: string): Promise<string | null> {
  try {
    const t = (await ctx.terminals.list()).find((x) => x.id === terminalId)
    const a = t?.agent
    if (!t || !a?.sessionId) return null
    const f = await ctx.agents.sessionFile({ providerId: a.providerId, sessionId: a.sessionId, cwd: t.cwd })
    return f ? homeFrom(f.path, f.homePath) : null
  } catch {
    return null
  }
}

async function dataDirOf(ctx: PluginContext, terminalId: string, root: string, probeName: string): Promise<string> {
  const cached = dataDirCache.get(root)
  if (cached) return cached
  const home = await homeDir(ctx, terminalId)
  if (home) {
    for (const dir of DATA_DIRS) {
      const rel = relToHome(imageAbs(root, dir, probeName), home)
      if (!rel) break // project outside the home folder: cannot check
      try {
        if (await ctx.fs.stat(rel, 'home')) {
          dataDirCache.set(root, dir)
          return dir
        }
      } catch {
        // not readable: try the next
      }
    }
  }
  // Could not verify: the release profile's name.
  return DATA_DIRS[0]
}

/** Write the images and return their absolute paths (in order). */
export async function saveImages(ctx: PluginContext, terminalId: string, images: readonly PendingImage[]): Promise<string[]> {
  if (images.length === 0) return []
  const toWrite = images.filter((i) => !i.path)
  if (toWrite.length === 0) return images.map((i) => i.path!)
  const project = ctx.project.current()
  if (!project) throw new Error('Open a project to attach images (they are saved in its .quadflow/local folder).')
  const names = new Map<PendingImage, string>()
  for (const img of toWrite) {
    const name = imageName(img.mime, Date.now(), Math.random().toString(36).slice(2, 8))
    await ctx.fs.writeBytes(imageRel(name), img.bytes, SCOPE)
    names.set(img, name)
  }
  const dir = await dataDirOf(ctx, terminalId, project.root, names.get(toWrite[0])!)
  return images.map((i) => i.path ?? imageAbs(project.root, dir, names.get(i)!))
}

/** Remove attached images older than a day (best effort). */
export async function cleanupImages(ctx: PluginContext): Promise<void> {
  if (!ctx.project.current()) return
  try {
    const now = Date.now()
    for (const e of await ctx.fs.list(IMAGE_DIR, SCOPE)) {
      if (e.kind === 'file' && e.modifiedAt > 0 && now - e.modifiedAt > IMAGE_MAX_AGE_MS) {
        await ctx.fs.remove(imageRel(e.name), SCOPE).catch(() => undefined)
      }
    }
  } catch {
    // no images folder yet
  }
}
