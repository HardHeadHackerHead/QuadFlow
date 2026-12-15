/**
 * remark plugin: file paths in Markdown become things the chat can show or open. Pure (works on
 * the mdast tree; unit-tested in `test/paths.test.ts`).
 *
 * - inline code naming a file (`src/foo.ts:42`) → a link around it;
 * - links / images whose target is a file path (`[x](src/a.ts)`, `![](out/shot.png)`, `file:` URLs);
 * - a line that is only an image path (`out/shot.png`, `` `C:\tmp\shot.png` ``) → an image.
 *
 * File targets are rewritten to `#qf-path=<encoded>` (`encodePathHref`): react-markdown drops
 * targets with an unknown scheme (`C:\…`, `file:`), and the `a` / `img` renderers recognise this
 * form (`decodePathHref`) and resolve it against the session (`paths/PathLink.tsx`, `PathImage.tsx`).
 */
import { baseName, encodePathHref, isImagePath, looksLikeFilePath, pathFromHref, standaloneImagePath } from './detect.ts'

/** The slice of mdast this plugin touches. */
export interface MdNode {
  type: string
  value?: string
  url?: string
  alt?: string | null
  title?: string | null
  children?: MdNode[]
}

const image = (path: string): MdNode => ({ type: 'image', url: encodePathHref({ path }), alt: baseName(path), title: null })

/** Split text at lines that are only an image path. */
function splitText(value: string): MdNode[] | null {
  const lines = value.split('\n')
  if (!lines.some((l) => standaloneImagePath(l))) return null
  const out: MdNode[] = []
  let buf: string[] = []
  const flush = (trailingBreak: boolean) => {
    if (buf.length) out.push({ type: 'text', value: buf.join('\n') + (trailingBreak ? '\n' : '') })
    buf = []
  }
  lines.forEach((l, i) => {
    const p = standaloneImagePath(l)
    if (p) {
      flush(true)
      out.push(image(p))
      if (i < lines.length - 1) buf.push('') // keeps the line break after the image
    } else buf.push(l)
  })
  if (buf.length && !(buf.length === 1 && buf[0] === '')) flush(false)
  return out
}

const lineStartBefore = (n: MdNode | undefined) => !n || (n.type === 'text' && /(^|\n)\s*$/.test(n.value ?? '')) || n.type === 'break'
const lineEndAfter = (n: MdNode | undefined) => !n || (n.type === 'text' && /^[\s.:,;]*(\n|$)/.test(n.value ?? '')) || n.type === 'break'

function paragraph(children: MdNode[]): MdNode[] {
  const out: MdNode[] = []
  children.forEach((c, i) => {
    if (c.type === 'text' && c.value) {
      const split = splitText(c.value)
      if (split) {
        out.push(...split)
        return
      }
    }
    // `out/shot.png` alone on its line.
    if (c.type === 'inlineCode' && c.value && lineStartBefore(children[i - 1]) && lineEndAfter(children[i + 1])) {
      const p = standaloneImagePath(c.value)
      if (p) {
        out.push(image(p))
        return
      }
    }
    out.push(c)
  })
  return out
}

function walk(node: MdNode, inLink: boolean) {
  if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') return
  if (node.type === 'image' && node.url) {
    const ref = pathFromHref(node.url)
    if (ref && isImagePath(ref.path)) node.url = encodePathHref(ref)
    return
  }
  if (node.type === 'link' && node.url) {
    const ref = pathFromHref(node.url)
    if (ref) node.url = encodePathHref(ref)
  }
  const kids = node.children
  if (!kids) return
  if (node.type === 'paragraph') node.children = paragraph(kids)
  const link = inLink || node.type === 'link' || node.type === 'linkReference'
  node.children = node.children!.map((c) => {
    if (!link && c.type === 'inlineCode' && c.value) {
      const ref = looksLikeFilePath(c.value)
      if (ref) return { type: 'link', url: encodePathHref(ref), title: null, children: [c] }
    }
    walk(c, link)
    return c
  })
}

/** Transform an mdast tree in place. */
export function transformPaths(tree: MdNode): MdNode {
  walk(tree, false)
  return tree
}

/** The remark plugin (`remarkPlugins={[remarkGfm, remarkPaths]}`). */
export function remarkPaths() {
  return (tree: MdNode) => {
    transformPaths(tree)
  }
}
