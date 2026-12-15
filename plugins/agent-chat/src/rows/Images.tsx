import { useEffect, useState } from 'react'

/** Full-size view of one image; click or Escape closes it. */
export function Lightbox({ url, onClose }: { url: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="qf-ac__lightbox" onClick={onClose} role="dialog" aria-label="Image">
      <img src={url} alt="" />
    </div>
  )
}

/** Thumbnails (data / blob URLs); click for full size. `pending`: sent, not in the transcript yet. */
export function Images({ urls, pending }: { urls: string[]; pending?: boolean }) {
  const [big, setBig] = useState<string | null>(null)
  return (
    <>
      <div className={`qf-ac__images${pending ? ' qf-ac__images--pending' : ''}`}>
        {urls.map((u, i) => (
          <img key={i} src={u} alt="" className="qf-ac__thumb" loading="lazy" decoding="async" onClick={() => setBig(u)} />
        ))}
      </div>
      {big && <Lightbox url={big} onClose={() => setBig(null)} />}
    </>
  )
}
