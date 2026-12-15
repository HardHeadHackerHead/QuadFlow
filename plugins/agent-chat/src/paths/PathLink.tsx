/**
 * Markdown links: file paths (`#qf-path=…`, see `remark.ts`) open in QuadFlow's Editor
 * (`editor/open`); web links open externally as before.
 */
import type { ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { usePaths } from './context'
import { decodePathHref, resolvePath, type PathRef, type ResolvedPath } from './detect'

/** Open a file: the Editor plugin for project files, else (or when it fails) the file manager. */
export async function openPath(ctx: PluginContext, r: ResolvedPath): Promise<void> {
  if (r.candidates.some((c) => c.scope === 'project')) {
    try {
      await ctx.commands.execute('editor/open', { path: r.abs })
      return
    } catch {
      // Editor not installed / disabled: show it in the file manager instead.
    }
  }
  const c = r.candidates[0]
  try {
    await ctx.shell.revealInFileManager(c.rel, c.scope)
  } catch (e) {
    ctx.notifications.toast({ kind: 'error', title: 'Could not open the file', body: e instanceof Error ? e.message : String(e) })
  }
}

const where = (ref: PathRef) => (ref.line ? `:${ref.line}${ref.col ? `:${ref.col}` : ''}` : '')

export function PathLink({ href, children }: { href?: string; children?: ReactNode }) {
  const paths = usePaths()
  const ref = decodePathHref(href)
  if (!ref) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    )
  }
  const resolved = paths ? resolvePath(ref.path, paths.env) : null
  if (!paths || !resolved) return <span title={`${ref.path}${where(ref)}`}>{children}</span>
  return (
    <a
      href="#"
      className="qf-ac__pathlink"
      title={`Open ${resolved.abs}${where(ref)}`}
      onClick={(e) => {
        e.preventDefault()
        void openPath(paths.ctx, resolved)
      }}
    >
      {children}
    </a>
  )
}
