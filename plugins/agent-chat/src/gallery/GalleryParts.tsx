/**
 * The gallery's building blocks, shared by the Artifacts panel (this session) and the project
 * Gallery tile (every session): page cards with live thumbnails, an image grid with a full-size
 * viewer, and the published links. Data comes from the caller (model.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PluginContext } from '@quadflow/plugin-api'
import { useOverlay } from '@quadflow/ui'
import { PageThumb } from '../show/HtmlCard'
import { resolvePath, type PathEnv } from '../paths/detect'
import { loadImage } from '../paths/load'
import { NO_STATUS, shortWhen, type GalleryImage, type GalleryLink, type GalleryPage, type PageStatus } from './model.ts'

const PROVIDER: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }

// ---- icons ---------------------------------------------------------------------------------------

export type IconName = 'pin' | 'pin-on' | 'pop' | 'jump' | 'search' | 'open' | 'copy' | 'grid' | 'chat' | 'close' | 'prev' | 'next' | 'min' | 'shrink' | 'full' | 'chats'
export function Icon({ name, size = 13 }: { name: IconName; size?: number }) {
  const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const d: Record<string, ReactNode> = {
    pin: <path {...s} d="M9.8 1.8 14.2 6.2l-1.4.6-2.6 2.6.3 3-1 1-3.1-3.1-3.6 3.6M5.6 10.3 2.5 7.2l1-1 3 .3 2.6-2.6z" />,
    'pin-on': <path {...s} fill="currentColor" d="M9.8 1.8 14.2 6.2l-1.4.6-2.6 2.6.3 3-1 1-3.1-3.1-3.6 3.6M5.6 10.3 2.5 7.2l1-1 3 .3 2.6-2.6z" />,
    pop: <path {...s} d="M9 2.5h4.5V7M13.5 2.5 8 8M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" />,
    jump: <path {...s} d="M3 3.5h7.5a3 3 0 0 1 0 6H4M6.5 6.5 3.5 9.5l3 3" />,
    search: <path {...s} d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.6 10.6 14 14" />,
    open: <path {...s} d="M2.5 8s2-4.5 5.5-4.5S13.5 8 13.5 8 11.5 12.5 8 12.5 2.5 8 2.5 8zM8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z" />,
    copy: <path {...s} d="M5.5 5.5h7v7h-7zM3.5 10.5v-7h7" />,
    grid: <path {...s} d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" />,
    chat: <path {...s} d="M3 4.5A2 2 0 0 1 5 2.5h6a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7.5L4.5 13v-2.5H5a2 2 0 0 1-2-2z" />,
    close: <path {...s} d="M4 4l8 8M12 4l-8 8" />,
    prev: <path {...s} d="M10 3 5 8l5 5" />,
    next: <path {...s} d="M6 3l5 5-5 5" />,
    min: <path {...s} d="M4 8h8" />,
    shrink: <path {...s} d="M9.5 2.5v4h4M13.5 2.5l-4 4M6.5 13.5v-4h-4M2.5 13.5l4-4" />,
    full: <path {...s} d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />,
    chats: <path {...s} d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 10.5 4v3A1.5 1.5 0 0 1 9 8.5H6L4 10V8.5A1.5 1.5 0 0 1 2.5 7zM12 6.5h.5A1.5 1.5 0 0 1 14 8v3a1.5 1.5 0 0 1-1.5 1.5H12V14l-2-1.5H8.5A1.5 1.5 0 0 1 7 11v-.5" />,
  }
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
      {d[name]}
    </svg>
  )
}

// ---- pages ---------------------------------------------------------------------------------------

export interface PageActions {
  /** The main action (click / Enter): jump to it in the chat, or open a preview. */
  onOpen: (p: GalleryPage) => void
  openLabel: string
  onPopOut: (p: GalleryPage) => void
  onPin: (p: GalleryPage, on: boolean) => void
  /** Secondary: show it in its chat (project gallery). */
  onJump?: (p: GalleryPage) => void
}

function StatusBadges({ s }: { s: PageStatus }) {
  return (
    <>
      {s.waiting && s.answer !== 'submitted' && s.answer !== 'declined' ? (
        <span className="qf-ac__gbadge qf-ac__gbadge--wait">Waiting</span>
      ) : s.answer === 'submitted' ? (
        <span className="qf-ac__gbadge qf-ac__gbadge--done">✓ Answered</span>
      ) : s.answer === 'declined' ? (
        <span className="qf-ac__gbadge">Skipped</span>
      ) : s.answer === 'draft' || s.answer === 'editing' ? (
        <span className="qf-ac__gbadge">Draft</span>
      ) : null}
      {s.live && <span className="qf-ac__gbadge qf-ac__gbadge--live">{s.revision > 1 ? `Live · v${s.revision}` : 'Live'}</span>}
      {s.feedback && (
        <span className={`qf-ac__gbadge qf-ac__gbadge--fb qf-ac__gbadge--${s.feedback}`} title={s.feedback === 'up' ? 'You liked it' : 'You disliked it'}>
          {s.feedback === 'up' ? '👍' : '👎'}
        </span>
      )}
    </>
  )
}

export function PageCard(p: { page: GalleryPage; status: PageStatus; pinned: boolean; env: { projectRoot: string | null; home: string | null }; actions: PageActions; compact?: boolean }) {
  const { page, status, pinned, actions } = p
  const ref = useMemo(() => ({ id: page.id, title: page.title, file: page.file ?? null }), [page.id, page.title, page.file])
  const sess = page.session
  return (
    <div className={`qf-ac__gcard${pinned ? ' qf-ac__gcard--pinned' : ''}`} role="listitem" data-testid="gallery-page" data-page={page.id} data-pinned={pinned ? '1' : undefined}>
      <button className="qf-ac__gmain" onClick={() => actions.onOpen(page)} title={`${page.title}\n${actions.openLabel}`} aria-label={`${page.title}: ${actions.openLabel}`}>
        <PageThumb page={ref} env={p.env} rev={status.revision} title={page.title} />
        <span className="qf-ac__gtext">
          <span className="qf-ac__gtitle">{page.title}</span>
          <span className="qf-ac__gmeta">
            <span>{shortWhen(page.at)}</span>
            {sess && (
              <span className="qf-ac__gsess" title={`${PROVIDER[sess.providerId] ?? sess.providerId} · ${sess.sessionId}`}>
                · {sess.title || `Session ${sess.sessionId.slice(0, 8)}`}
              </span>
            )}
          </span>
          <span className="qf-ac__gbadges">
            <StatusBadges s={status} />
          </span>
        </span>
      </button>
      <span className="qf-ac__gacts">
        <button className={`qf-ac__gact${pinned ? ' qf-ac__gact--on' : ''}`} onClick={() => actions.onPin(page, !pinned)} title={pinned ? 'Unpin' : 'Pin: keep it first here and at the top of its chat'} aria-label={pinned ? `Unpin ${page.title}` : `Pin ${page.title}`} aria-pressed={pinned} data-testid="gallery-pin">
          <Icon name={pinned ? 'pin-on' : 'pin'} />
        </button>
        <button className="qf-ac__gact" onClick={() => actions.onPopOut(page)} title="Pop out into its own tile" aria-label={`Pop out ${page.title}`} data-testid="gallery-popout">
          <Icon name="pop" />
        </button>
        {actions.onJump && page.session && (
          <button className="qf-ac__gact" onClick={() => actions.onJump!(page)} title="Show it in its chat" aria-label={`Show ${page.title} in its chat`} data-testid="gallery-jump">
            <Icon name="chat" />
          </button>
        )}
      </span>
      {pinned && (
        <span className="qf-ac__gpinmark" aria-hidden>
          <Icon name="pin-on" size={11} />
        </span>
      )}
    </div>
  )
}

export function PageGrid(p: { pages: GalleryPage[]; status: ReadonlyMap<string, PageStatus>; pinned: ReadonlySet<string>; env: { projectRoot: string | null; home: string | null }; actions: PageActions; empty: ReactNode }) {
  if (!p.pages.length) return <div className="qf-ac__gempty">{p.empty}</div>
  return (
    <div className="qf-ac__ggrid" role="list" data-testid="gallery-pages">
      {p.pages.map((pg) => (
        <PageCard key={pg.id} page={pg} status={p.status.get(pg.id) ?? NO_STATUS} pinned={p.pinned.has(pg.id)} env={p.env} actions={p.actions} />
      ))}
    </div>
  )
}

// ---- images --------------------------------------------------------------------------------------

/** A blob / data URL for a gallery image (read from disk when it is a file). */
export function useImageUrl(ctx: PluginContext, env: PathEnv | null, im: GalleryImage | null, on: boolean): { url: string | null; error: string | null } {
  const [r, setR] = useState<{ url: string | null; error: string | null }>({ url: im?.src || null, error: null })
  const key = im ? `${im.key}|${im.src.length}|${im.local ?? ''}|${im.path ?? ''}` : ''
  useEffect(() => {
    if (!im) return setR({ url: null, error: null })
    if (im.src) return setR({ url: im.src, error: null })
    if (!on) return
    let live = true
    const done = (url: string) => live && setR({ url, error: null })
    const fail = (e: unknown) => live && setR({ url: null, error: e instanceof Error ? e.message : String(e) })
    if (im.local) {
      const o = env?.projectRoot ? { projectRoot: env.projectRoot } : undefined
      const ext = im.local.split('.').pop() ?? 'png'
      ctx.fs
        .readBytes(im.local, 'projectPluginLocal', o)
        .then((b) => done(URL.createObjectURL(new Blob([b as BlobPart], { type: `image/${ext === 'jpg' ? 'jpeg' : ext}` }))), fail)
    } else if (im.path && env) {
      const res = resolvePath(im.path, env)
      if (!res) fail(new Error('Not readable from here'))
      else loadImage(ctx, res).then(done, fail)
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, key, on, env?.projectRoot, env?.home, env?.cwd])
  return r
}

function ImageTile(p: { ctx: PluginContext; env: PathEnv | null; im: GalleryImage; onOpen: () => void; showSession: boolean }) {
  const box = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || near) return
    if (typeof IntersectionObserver === 'undefined') return setNear(true)
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '300px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  const { url, error } = useImageUrl(p.ctx, p.env, p.im, near)
  const [loaded, setLoaded] = useState(false)
  return (
    <button ref={box} className="qf-ac__gimg" onClick={p.onOpen} title={`${p.im.label}${p.im.path ? `\n${p.im.path}` : ''}`} data-testid="gallery-image">
      <span className="qf-ac__gimgbox">
        {url && <img src={url} alt={p.im.label} decoding="async" className={loaded ? 'is-loaded' : ''} onLoad={() => setLoaded(true)} />}
        {error && <span className="qf-ac__gimgerr">{error}</span>}
      </span>
      <span className="qf-ac__gimglabel">
        <span>{p.im.label}</span>
        <span className="qf-ac__gmeta">
          {shortWhen(p.im.at)}
          {p.showSession && p.im.session ? ` · ${p.im.session.title || 'Session'}` : ''}
        </span>
      </span>
    </button>
  )
}

export function ImageGrid(p: { ctx: PluginContext; env: PathEnv | null; images: GalleryImage[]; onJump?: (im: GalleryImage) => void; jumpLabel?: string; showSession?: boolean; empty: ReactNode }) {
  const [open, setOpen] = useState<number | null>(null)
  if (!p.images.length) return <div className="qf-ac__gempty">{p.empty}</div>
  return (
    <>
      <div className="qf-ac__gimggrid" data-testid="gallery-images">
        {p.images.map((im, i) => (
          <ImageTile key={`${im.key}:${i}`} ctx={p.ctx} env={p.env} im={im} onOpen={() => setOpen(i)} showSession={!!p.showSession} />
        ))}
      </div>
      {open !== null && <Viewer ctx={p.ctx} env={p.env} images={p.images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onJump={p.onJump} jumpLabel={p.jumpLabel} />}
    </>
  )
}

/** Full-size viewer: ← / → step through the images, Esc closes; "Show in chat" jumps. */
function Viewer(p: { ctx: PluginContext; env: PathEnv | null; images: GalleryImage[]; index: number; onIndex: (i: number) => void; onClose: () => void; onJump?: (im: GalleryImage) => void; jumpLabel?: string }) {
  const im = p.images[p.index]
  const { url, error } = useImageUrl(p.ctx, p.env, im, true)
  const n = p.images.length
  const step = useCallback((d: number) => p.onIndex((p.index + d + n) % n), [p, n])
  useOverlay(undefined, true)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') p.onClose()
      else if (e.key === 'ArrowRight' && n > 1) step(1)
      else if (e.key === 'ArrowLeft' && n > 1) step(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p, n, step])
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  return createPortal(
    <div className="qf-ac__lightbox qf-ac__gviewer" onClick={p.onClose} role="dialog" aria-label={im.label} data-testid="gallery-viewer">
      {url ? <img src={url} alt={im.label} onClick={stop} /> : <span className="qf-ac__gimgerr">{error ?? 'Loading…'}</span>}
      <button className="qf-ac__lbclose" onClick={p.onClose} aria-label="Close">
        ×
      </button>
      {n > 1 && (
        <>
          <button className="qf-ac__lbnav qf-ac__lbnav--prev" onClick={(e) => (stop(e), step(-1))} aria-label="Previous image">
            ‹
          </button>
          <button className="qf-ac__lbnav qf-ac__lbnav--next" onClick={(e) => (stop(e), step(1))} aria-label="Next image">
            ›
          </button>
        </>
      )}
      <div className="qf-ac__gviewbar" onClick={stop}>
        <span className="qf-ac__gviewname">
          {im.label}
          {n > 1 && (
            <span className="qf-ac__gmeta">
              {' '}
              {p.index + 1} / {n}
            </span>
          )}
        </span>
        {p.onJump && (
          <button className="qf-ac__htmlbtn" onClick={() => (p.onClose(), p.onJump!(im))}>
            {p.jumpLabel ?? 'Show in chat'}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

// ---- published links -----------------------------------------------------------------------------

export function LinkList(p: { links: GalleryLink[]; onJump?: (l: GalleryLink) => void; showSession?: boolean; empty: ReactNode }) {
  if (!p.links.length) return <div className="qf-ac__gempty">{p.empty}</div>
  return (
    <ul className="qf-ac__glinks" data-testid="gallery-links">
      {p.links.map((l) => (
        <li key={l.url} className="qf-ac__glink">
          <span className="qf-ac__glinkicon" aria-hidden>
            ↗
          </span>
          <span className="qf-ac__glinktext">
            <span className="qf-ac__gtitle">{l.title}</span>
            <span className="qf-ac__gmeta">
              {l.url.replace(/^https:\/\//, '')}
              {l.at ? ` · ${shortWhen(l.at)}` : ''}
              {p.showSession && l.session ? ` · ${l.session.title || 'Session'}` : ''}
            </span>
          </span>
          <span className="qf-ac__gacts qf-ac__gacts--row">
            {p.onJump && (
              <button className="qf-ac__gact" onClick={() => p.onJump!(l)} title="Show where it was published" aria-label={`Show where ${l.title} was published`}>
                <Icon name="chat" />
              </button>
            )}
            <a className="qf-ac__gact qf-ac__gact--text" href={l.url} target="_blank" rel="noreferrer noopener" title={l.url}>
              Open
            </a>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The search field and filter chips above the pages. */
export function PageFilters(p: { q: string; onQ: (q: string) => void; filter: string; onFilter: (f: 'all' | 'pinned' | 'asks' | 'live') => void; counts: { all: number; pinned: number; asks: number; live: number } }) {
  const chips: { id: 'all' | 'pinned' | 'asks' | 'live'; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'pinned', label: 'Pinned' },
    { id: 'asks', label: 'Asks' },
    { id: 'live', label: 'Live' },
  ]
  return (
    <div className="qf-ac__gfilters">
      <label className="qf-ac__gsearch">
        <Icon name="search" />
        <input value={p.q} onChange={(e) => p.onQ(e.target.value)} placeholder="Search pages" aria-label="Search pages" data-testid="gallery-search" onKeyDown={(e) => e.key === 'Escape' && p.q && (e.stopPropagation(), p.onQ(''))} />
      </label>
      <span className="qf-ac__gchips" role="group" aria-label="Filter">
        {chips.map((c) =>
          c.id === 'all' || p.counts[c.id] > 0 ? (
            <button key={c.id} className={`qf-ac__gchip${p.filter === c.id ? ' qf-ac__gchip--on' : ''}`} aria-pressed={p.filter === c.id} onClick={() => p.onFilter(c.id)}>
              {c.label}
              <span>{p.counts[c.id]}</span>
            </button>
          ) : null,
        )}
      </span>
    </div>
  )
}

