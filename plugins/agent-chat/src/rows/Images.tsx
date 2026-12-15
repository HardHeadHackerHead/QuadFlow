import { useCallback, useEffect, useState } from 'react'

/** How many gallery tiles show before the last one becomes "+N". */
const MAX_TILES = 6

/**
 * Full-size viewer. With several images: ← / → (or the side buttons) step through them, the
 * counter shows where you are. Click the backdrop or press Escape to close.
 */
export function Lightbox({ urls, index = 0, url, onClose }: { urls?: string[]; index?: number; url?: string; onClose: () => void }) {
  const list = urls ?? (url ? [url] : [])
  const [i, setI] = useState(Math.min(index, list.length - 1))
  const many = list.length > 1
  const step = useCallback((d: number) => setI((cur) => (cur + d + list.length) % list.length), [list.length])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (many && e.key === 'ArrowRight') step(1)
      else if (many && e.key === 'ArrowLeft') step(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, many, step])
  if (list.length === 0) return null
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  return (
    <div className="qf-ac__lightbox" onClick={onClose} role="dialog" aria-label="Image viewer">
      <img src={list[i]} alt="" onClick={stop} />
      <button className="qf-ac__lbclose" onClick={onClose} aria-label="Close">×</button>
      {many && (
        <>
          <button className="qf-ac__lbnav qf-ac__lbnav--prev" onClick={(e) => (stop(e), step(-1))} aria-label="Previous image">‹</button>
          <button className="qf-ac__lbnav qf-ac__lbnav--next" onClick={(e) => (stop(e), step(1))} aria-label="Next image">›</button>
          <span className="qf-ac__lbcount">
            {i + 1} / {list.length}
          </span>
        </>
      )}
    </div>
  )
}

/** One image, faded in once loaded. */
function Img({ src, className, onClick }: { src: string; className: string; onClick: () => void }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <img
      src={src}
      alt=""
      className={`${className}${loaded ? ' is-loaded' : ''}`}
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      onClick={onClick}
    />
  )
}

/**
 * Images (data / blob URLs): one image at its natural size (capped by the Image size setting);
 * several as a responsive gallery of even tiles — as many columns as the width allows, "+N" after
 * {@link MAX_TILES}. Click any image for the viewer. `pending`: sent, not in the transcript yet.
 */
export function Images({ urls, pending }: { urls: string[]; pending?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  if (urls.length === 0) return null
  const cls = `qf-ac__images${pending ? ' qf-ac__images--pending' : ''}`
  const viewer = open !== null && <Lightbox urls={urls} index={open} onClose={() => setOpen(null)} />
  if (urls.length === 1) {
    return (
      <>
        <div className={cls}>
          <Img src={urls[0]} className="qf-ac__thumb" onClick={() => !pending && setOpen(0)} />
        </div>
        {viewer}
      </>
    )
  }
  const shown = urls.slice(0, MAX_TILES)
  const more = urls.length - shown.length
  return (
    <>
      <div className={`${cls} qf-ac__gallery`} data-count={Math.min(urls.length, MAX_TILES)}>
        {shown.map((u, i) => (
          <div key={i} className="qf-ac__tile">
            <Img src={u} className="qf-ac__tileimg" onClick={() => !pending && setOpen(i)} />
            {more > 0 && i === shown.length - 1 && (
              <button className="qf-ac__tilemore" onClick={() => !pending && setOpen(i)} aria-label={`${more} more images`}>
                +{more}
              </button>
            )}
          </div>
        ))}
      </div>
      {viewer}
    </>
  )
}
