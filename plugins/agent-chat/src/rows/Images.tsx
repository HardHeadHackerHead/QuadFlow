import { useState } from 'react'

/** Thumbnails (data URLs); click for full size. */
export function Images({ urls }: { urls: string[] }) {
  const [big, setBig] = useState<string | null>(null)
  return (
    <>
      <div className="qf-ac__images">
        {urls.map((u, i) => (
          <img key={i} src={u} alt="" className="qf-ac__thumb" onClick={() => setBig(u)} />
        ))}
      </div>
      {big && (
        <div className="qf-ac__lightbox" onClick={() => setBig(null)} role="dialog" aria-label="Image">
          <img src={big} alt="" />
        </div>
      )}
    </>
  )
}
