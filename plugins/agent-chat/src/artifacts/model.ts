/**
 * What the session produced, for the Artifacts panel. Pure (unit-tested): one pass over the
 * transcript items.
 *
 * - **Files**: every file the agent created, edited or deleted (Write / Edit / MultiEdit /
 *   NotebookEdit / Delete — Codex file changes arrive as the same tools), newest change first.
 * - **Pages**: pages shown with `quadflow show`.
 * - **Images**: images pasted into the chat, images tools returned (screenshots, Read of an
 *   image file), image files the agent named on a line of their own (the chat shows those inline)
 *   and PNGs `quadflow show snapshot` wrote.
 * - **Published**: pages published to claude.ai with Claude Code's Artifact tool (their link).
 *
 * Every entry names the item it came from, so the panel can jump there.
 */
import type { ChatItem } from '../transcript.ts'
import { codeOnly, isShowTool, parseShowOutput } from '../show/detect.ts'
import { standaloneImagePath } from '../paths/detect.ts'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export type FileChange = 'created' | 'edited' | 'deleted'

export interface ArtifactFile {
  path: string
  /** The latest change; a file created and then edited stays "created". */
  change: FileChange
  /** How many changes the session made to it. */
  edits: number
  /** Lines added / removed over all its changes (when the diff is known). */
  added: number
  removed: number
  /** The latest change's item. */
  itemId: string
  at: string | null
}

export interface ArtifactPage {
  id: string
  title: string
  /** The copy's absolute path, as the command printed it. */
  file?: string | null
  itemId: string
  at: string | null
}

export interface ArtifactImage {
  /** Data URL (an image in the transcript), or '' for a file (`path`). */
  src: string
  /** An image file the agent named (read from disk when shown). */
  path?: string
  label: string
  itemId: string
  at: string | null
}

export interface ArtifactLink {
  url: string
  title: string
  itemId: string
  at: string | null
}

export interface Artifacts {
  files: ArtifactFile[]
  pages: ArtifactPage[]
  images: ArtifactImage[]
  published: ArtifactLink[]
  total: number
}

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Delete'])
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p
/** A claude.ai artifact link in a tool's output. */
const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/

function filePathOf(it: ToolItem): string {
  return str(it.input.file_path) || str(it.input.notebook_path) || str(it.input.path)
}

function diffCount(it: ToolItem): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const h of it.result?.patch ?? []) {
    for (const l of h.lines) {
      if (l.startsWith('+')) added++
      else if (l.startsWith('-')) removed++
    }
  }
  if (!it.result?.patch?.length && it.name === 'Write') added = str(it.input.content).split('\n').length
  return { added, removed }
}

function changeOf(it: ToolItem): FileChange {
  if (it.name === 'Delete') return 'deleted'
  if (it.name === 'Write' && !/updated successfully|has been (updated|overwritten)/i.test(it.result?.text ?? '')) return 'created'
  return 'edited'
}

export function collectArtifacts(items: readonly ChatItem[]): Artifacts {
  const files = new Map<string, ArtifactFile & { order: number }>()
  const pages: ArtifactPage[] = []
  const images: ArtifactImage[] = []
  const published: ArtifactLink[] = []
  const seenPages = new Set<string>()
  const seenUrls = new Set<string>()

  const seenPaths = new Set<string>()
  const addPath = (path: string, label: string, itemId: string, at: string | null) => {
    const k = path.replace(/\\/g, '/').toLowerCase()
    if (seenPaths.has(k)) return
    seenPaths.add(k)
    images.push({ src: '', path, label, itemId, at })
  }
  items.forEach((it, index) => {
    if (it.kind === 'assistant') {
      for (const line of it.text.split(/\r?\n/)) {
        const md = /^\s*!\[[^\]]*\]\(<?([^)>]+)>?\)\s*$/.exec(line)
        const p = md ? standaloneImagePath(md[1]) : standaloneImagePath(line)
        if (p) addPath(p, base(p), it.id, it.at)
      }
      return
    }
    if (it.kind === 'user') {
      it.images.forEach((src, i) => images.push({ src, label: it.images.length > 1 ? `Pasted image ${i + 1}` : 'Pasted image', itemId: it.id, at: it.at }))
      return
    }
    if (it.kind !== 'tool') return
    const r = it.result
    if (FILE_TOOLS.has(it.name)) {
      const path = filePathOf(it)
      if (!path || !r || r.isError) return
      const d = diffCount(it)
      const prev = files.get(path)
      const change = changeOf(it)
      files.set(path, {
        path,
        // Created this session and then edited: still a new file (unless deleted since).
        change: prev?.change === 'created' && change === 'edited' ? 'created' : change,
        edits: (prev?.edits ?? 0) + 1,
        added: (prev?.added ?? 0) + d.added,
        removed: (prev?.removed ?? 0) + d.removed,
        itemId: it.id,
        at: it.at,
        order: index,
      })
      return
    }
    if (isShowTool(it)) {
      const page = r && !r.isError ? parseShowOutput(r.text) : null
      if (page && !seenPages.has(page.id)) {
        seenPages.add(page.id)
        pages.push({ id: page.id, title: page.title || page.id, file: page.file, itemId: it.id, at: it.at })
      }
      return
    }
    // `quadflow show snapshot`: the PNG it wrote.
    if (r && !r.isError && (it.name === 'Bash' || it.name === 'PowerShell') && /quadflow\S*\s+(?:--\S+\s+)*show\s+snapshot\b/i.test(codeOnly(str(it.input.command)))) {
      const png = /^Snapshot:\s*(.+\.png)\s*$/im.exec(r.text)?.[1] ?? /"file"\s*:\s*"((?:[^"\\]|\\.)*\.png)"/.exec(r.text)?.[1]?.replace(/\\\\/g, '\\')
      const title = /^Page:\s*(.+?)\s+—/m.exec(r.text)?.[1]
      if (png) addPath(png, title ? `Snapshot · ${title}` : `Snapshot · ${base(png)}`, it.id, it.at)
    }
    if (r && !r.isError && /artifact/i.test(it.name)) {
      const url = ARTIFACT_URL.exec(r.text)?.[0]
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url)
        const title = str(it.input.title) || (filePathOf(it) ? base(filePathOf(it)) : '') || 'Artifact'
        published.push({ url, title, itemId: it.id, at: it.at })
      }
    }
    if (r?.images.length) {
      const file = filePathOf(it)
      const label = file ? base(file) : it.name === 'Read' ? 'Image' : `${it.name} image`
      r.images.forEach((src, i) => images.push({ src, label: r.images.length > 1 ? `${label} ${i + 1}` : label, itemId: it.id, at: it.at }))
    }
  })

  const fileList: ArtifactFile[] = [...files.values()].sort((a, b) => b.order - a.order).map(({ order: _order, ...f }) => f)
  return {
    files: fileList,
    pages: pages.reverse(),
    images: images.reverse(),
    published: published.reverse(),
    total: fileList.length + pages.length + images.length + published.length,
  }
}
