/**
 * Load an image file named in a message (`fs.readBytes` → blob URL; the sandbox CSP allows
 * `img-src blob:`). Cached by path, size and modification time, so a screenshot rewritten at the
 * same path shows the new picture.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { imageMime, type ResolvedPath } from './detect'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_CACHED = 150

const cache = new Map<string, Promise<string>>()

export class ImageLoadError extends Error {}

/** A blob URL of the first readable candidate. Rejects with a short, user-facing message. */
export async function loadImage(ctx: PluginContext, r: ResolvedPath): Promise<string> {
  let lastError = 'Not found'
  for (const c of r.candidates) {
    let st
    try {
      st = await ctx.fs.stat(c.rel, c.scope)
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
      continue
    }
    if (!st) continue
    if (st.kind !== 'file') throw new ImageLoadError('Not a file')
    if (st.size > MAX_IMAGE_BYTES) throw new ImageLoadError(`Larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`)
    const key = `${c.scope}:${c.rel}:${st.size}:${st.modifiedAt}`
    let p = cache.get(key)
    if (!p) {
      p = ctx.fs.readBytes(c.rel, c.scope).then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: imageMime(c.rel) })))
      p.catch(() => cache.delete(key))
      cache.set(key, p)
      if (cache.size > MAX_CACHED) {
        const oldest = cache.keys().next().value as string
        const gone = cache.get(oldest)
        cache.delete(oldest)
        // Images still on screen keep their decoded copy; a later render loads it again.
        void gone?.then((u) => setTimeout(() => URL.revokeObjectURL(u), 60_000)).catch(() => undefined)
      }
    }
    return p
  }
  throw new ImageLoadError(lastError)
}
