/**
 * An image file named in a message, shown inline: loaded when scrolled into view, through
 * `fs.readBytes` (`paths/load.ts`). Unreadable paths stay text. Renders spans only (it sits inside
 * a Markdown paragraph).
 */
import { useEffect, useRef, useState } from 'react'
import { Lightbox } from '../rows/Images'
import { usePaths } from './context'
import { decodePathHref, resolvePath } from './detect'
import { loadImage } from './load'
import { PathLink } from './PathLink'

type Load = { kind: 'idle' } | { kind: 'ok'; url: string } | { kind: 'error'; message: string }

export function PathImage({ src, alt }: { src?: string; alt?: string }) {
  const ref = decodePathHref(src)
  if (!ref) return src ? <img src={src} alt={alt ?? ''} className="qf-ac__thumb is-loaded" /> : null
  return <FileImage path={ref.path} href={src!} />
}

function FileImage({ path, href }: { path: string; href: string }) {
  const paths = usePaths()
  const resolved = paths ? resolvePath(path, paths.env) : null
  const key = resolved ? resolved.candidates.map((c) => `${c.scope}:${c.rel}`).join('|') : ''
  const box = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [load, setLoad] = useState<Load>({ kind: 'idle' })
  const [big, setBig] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el || visible) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '400px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible, key])

  useEffect(() => {
    if (!visible || !paths || !resolved) return
    let live = true
    setLoad({ kind: 'idle' })
    loadImage(paths.ctx, resolved).then(
      (url) => live && setLoad({ kind: 'ok', url }),
      (e) => live && setLoad({ kind: 'error', message: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, paths?.ctx, key])

  if (!resolved || load.kind === 'error') {
    return (
      <span className="qf-ac__pathimg qf-ac__pathimg--text" title={load.kind === 'error' ? `${path}: ${load.message}` : path}>
        <PathLink href={href}>
          <code className="qf-ac__icode">{path}</code>
        </PathLink>
      </span>
    )
  }
  return (
    <span ref={box} className="qf-ac__pathimg" title={resolved.abs}>
      {load.kind === 'ok' ? (
        <img src={load.url} alt={path} className="qf-ac__thumb is-loaded" onClick={() => setBig(true)} />
      ) : (
        <span className="qf-ac__pathimg-ph">{path}</span>
      )}
      {big && load.kind === 'ok' && <Lightbox url={load.url} onClose={() => setBig(false)} />}
    </span>
  )
}
