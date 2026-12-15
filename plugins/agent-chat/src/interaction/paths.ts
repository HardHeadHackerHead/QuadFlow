/**
 * Path helpers for attached images. Pure (unit-tested).
 *
 * Images are written with `fs.writeBytes(name, bytes, 'projectPluginLocal')` — no permission
 * needed — and the agent gets their absolute path. The plugin API does not return absolute paths,
 * so the path is rebuilt the way the host computes that scope's root (quadflow-core
 * `plugins/host/fs.rs` `scope_root`): `<project root>/<data dir>/local/plugins/<plugin id>/`,
 * where the data dir is `.quadflow` (or `.quadflow-dev` in the dev profile). Which one is checked by
 * stat-ing the written file through the `home` scope when the project is inside the home folder.
 */

export const PLUGIN_ID = 'agent-chat'
export const IMAGE_DIR = 'images'
export const DATA_DIRS = ['.quadflow', '.quadflow-dev'] as const

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** The separator a path uses (`\` for Windows paths). */
export const sepOf = (p: string) => (/^[a-zA-Z]:\\|^\\\\/.test(p) || (p.includes('\\') && !p.includes('/')) ? '\\' : '/')

/** Join with the separator of `root`. */
export function joinPath(root: string, ...parts: string[]): string {
  const sep = sepOf(root)
  const base = root.replace(/[\\/]+$/, '')
  return [base, ...parts.flatMap((p) => p.split(/[\\/]/)).filter(Boolean)].join(sep)
}

/** The relative (in-scope) path of an image file. */
export const imageRel = (name: string) => `${IMAGE_DIR}/${name}`

/** Absolute path of an image in `projectPluginLocal`, for the given data dir name. */
export function imageAbs(projectRoot: string, dataDir: string, name: string): string {
  return joinPath(projectRoot, dataDir, 'local', 'plugins', PLUGIN_ID, IMAGE_DIR, name)
}

/** Home folder from a file's absolute path and its home-relative path (`agents.sessionFile`). */
export function homeFrom(path: string, homePath: string | null): string | null {
  if (!homePath) return null
  const p = norm(path)
  const h = norm(homePath).replace(/^\/+/, '')
  if (!p.toLowerCase().endsWith('/' + h.toLowerCase())) return null
  return path.slice(0, p.length - h.length - 1)
}

/** `abs` relative to `home` (`/`-separated), or null when outside it. Case-insensitive (Windows, macOS). */
export function relToHome(abs: string, home: string): string | null {
  const a = norm(abs)
  const h = norm(home)
  if (!a.toLowerCase().startsWith(h.toLowerCase() + '/')) return null
  return a.slice(h.length + 1)
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Supported image MIME type → file extension (null: not an image Claude can read). */
export const imageExt = (mime: string): string | null => EXT[mime.toLowerCase()] ?? null

/** A unique file name for an attached image. */
export function imageName(mime: string, now: number, rand: string): string {
  return `img-${now}-${rand}.${imageExt(mime) ?? 'png'}`
}

/** Files older than this are removed when the composer opens. */
export const IMAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000
