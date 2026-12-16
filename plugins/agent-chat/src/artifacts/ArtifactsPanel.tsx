/**
 * The Artifacts panel: what this session produced (`model.ts`), by kind — files the agent
 * changed; pages it showed, as a gallery of live thumbnails (pinned first, with their answer /
 * feedback / live state); images (pasted, returned by tools, named by the agent, snapshots) as a
 * thumbnail grid with a full-size viewer; pages it published to claude.ai. A row jumps to where it
 * happened in the chat; pages can be popped out and pinned; "All sessions" opens the project
 * Gallery (the same cards for every session of the project).
 */
import { useEffect, useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { openPath } from '../paths/PathLink'
import { resolvePath, type PathEnv } from '../paths/detect'
import type { Artifacts, FileChange } from './model'
import { ImageGrid, LinkList, PageFilters, PageGrid, Icon, type PageActions } from '../gallery/GalleryParts'
import { NO_STATUS, selectPages, type GalleryImage, type GalleryLink, type GalleryPage, type PageFilter } from '../gallery/model'
import { useRenders } from '../gallery/useRenders'
import { setPin, usePins } from '../show/pinStore'
import { openGallery, popOutPage } from '../show/popout'
import { flush } from '../show/answers'
import { PathContext, type PathContextValue } from '../paths/context'
import '../styles/artifacts.css'
import '../styles/gallery.css'

type Tab = 'files' | 'pages' | 'images' | 'published'

const TABS: { id: Tab; label: string }[] = [
  { id: 'pages', label: 'Pages' },
  { id: 'images', label: 'Images' },
  { id: 'published', label: 'Published' },
  { id: 'files', label: 'Files' },
]

const CHANGE_LABEL: Record<FileChange, string> = { created: 'New', edited: 'Edited', deleted: 'Deleted' }

export interface ArtifactsPanelProps {
  artifacts: Artifacts
  ctx: PluginContext
  env: PathEnv | null
  /** Show the item in the chat. */
  onJump: (itemId: string) => void
  onClose: () => void
}

/** A path for display: relative to the project when it is inside it. */
function shortPath(p: string, env: PathEnv | null): { dir: string; name: string } {
  let rel = p.replace(/\\/g, '/')
  const cwd = env?.cwd?.replace(/\\/g, '/').replace(/\/$/, '')
  if (cwd && rel.toLowerCase().startsWith(cwd.toLowerCase() + '/')) rel = rel.slice(cwd.length + 1)
  const i = rel.lastIndexOf('/')
  return i < 0 ? { dir: '', name: rel } : { dir: rel.slice(0, i + 1), name: rel.slice(i + 1) }
}

const ms = (at: string | null) => {
  const t = at ? Date.parse(at) : NaN
  return Number.isFinite(t) ? t : 0
}

export function ArtifactsPanel(p: ArtifactsPanelProps) {
  const a = p.artifacts
  const { ctx, env } = p
  const projectRoot = env?.projectRoot ?? null
  const counts: Record<Tab, number> = { files: a.files.length, pages: a.pages.length, images: a.images.length, published: a.published.length }
  // Start on the first kind that has something.
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => counts[t.id] > 0)?.id ?? 'pages')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<PageFilter>('all')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.qf-ac__gviewer')) p.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p.onClose])

  const renders = useRenders(ctx, projectRoot, tab === 'pages')
  const pins = usePins(ctx, projectRoot)
  const pinned = useMemo(() => new Set(pins.map((x) => x.id)), [pins])
  const pages = useMemo<GalleryPage[]>(
    () =>
      a.pages.map((pg) => {
        const m = renders.meta.get(pg.id)
        return { id: pg.id, title: m?.title ?? pg.title, at: m?.createdAt ? Date.parse(m.createdAt) : ms(pg.at), itemId: pg.itemId, file: pg.file ?? null }
      }),
    [a.pages, renders.meta],
  )
  const statusOf = (id: string) => renders.status.get(id) ?? NO_STATUS
  const shown = selectPages(pages, { q, filter, pins, status: statusOf })
  const pageCounts = {
    all: pages.length,
    pinned: pages.filter((x) => pinned.has(x.id)).length,
    asks: pages.filter((x) => statusOf(x.id).answer !== 'none' || statusOf(x.id).waiting).length,
    live: pages.filter((x) => statusOf(x.id).live).length,
  }
  const images = useMemo<GalleryImage[]>(() => a.images.map((im, i) => ({ key: `${im.itemId}:${i}`, src: im.src, path: im.path, label: im.label, at: ms(im.at), itemId: im.itemId })), [a.images])
  const links = useMemo<GalleryLink[]>(() => a.published.map((l) => ({ url: l.url, title: l.title, at: ms(l.at), itemId: l.itemId })), [a.published])

  const toast = (title: string) => (e: unknown) => ctx.notifications.toast({ kind: 'error', title, body: e instanceof Error ? e.message : String(e) })
  const actions: PageActions = {
    onOpen: (pg) => pg.itemId && p.onJump(pg.itemId),
    openLabel: 'Show it in the chat',
    onPopOut: (pg) => {
      void flush(pg.id)
      popOutPage(ctx, { id: pg.id, title: pg.title, file: pg.file ?? null, projectRoot }).catch(toast('Could not pop out the page'))
    },
    onPin: (pg, on) => void setPin(ctx, projectRoot, pg.id, pg.title, on).catch(toast('Could not save the pin')),
  }

  // The thumbnails read pages through the path context (the panel sits outside the chat list's).
  const pathCtx = useMemo<PathContextValue>(() => ({ ctx, env: env ?? { cwd: '', projectRoot, home: null } }), [ctx, env, projectRoot])
  const open = (path: string) => {
    const r = env ? resolvePath(path, env) : null
    if (r) void openPath(ctx, r)
  }

  return (
    <aside className="qf-ac__arts" aria-label="Artifacts" data-testid="agent-chat-artifacts">
      <div className="qf-ac__artshead">
        <span className="qf-ac__artstitle">Artifacts</span>
        <button className="qf-ac__artsall" onClick={() => void openGallery(ctx).catch(toast('Could not open the gallery'))} title="The project gallery: pages, images and links of every session of this project" data-testid="agent-chat-open-gallery">
          <Icon name="grid" size={12} />
          All sessions
          <span aria-hidden>→</span>
        </button>
        <button className="qf-ac__iconbtn" onClick={p.onClose} aria-label="Close" title="Close (Esc)">
          ×
        </button>
      </div>
      <div className="qf-ac__artstabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`qf-ac__artstab${tab === t.id ? ' qf-ac__artstab--on' : ''}`}
            onClick={() => setTab(t.id)}
            data-testid={`agent-chat-artifacts-tab-${t.id}`}
          >
            {t.label}
            <span className="qf-ac__artscount">{counts[t.id]}</span>
          </button>
        ))}
      </div>
      <PathContext.Provider value={pathCtx}>
      <div className="qf-ac__artsbody">
        {tab === 'pages' && (
          <>
            {pages.length > 3 && <PageFilters q={q} onQ={setQ} filter={filter} onFilter={setFilter} counts={pageCounts} />}
            <PageGrid
              pages={shown}
              status={renders.status}
              pinned={pinned}
              env={{ projectRoot, home: env?.home ?? null }}
              actions={actions}
              empty={pages.length ? 'No page matches.' : EMPTY.pages}
            />
          </>
        )}

        {tab === 'images' && <ImageGrid ctx={ctx} env={env} images={images} onJump={(im) => im.itemId && p.onJump(im.itemId)} empty={EMPTY.images} />}

        {tab === 'published' && <LinkList links={links} onJump={(l) => l.itemId && p.onJump(l.itemId)} empty={EMPTY.published} />}

        {tab === 'files' && counts.files === 0 && <p className="qf-ac__artsempty">{EMPTY.files}</p>}
        {tab === 'files' &&
          a.files.map((f) => {
            const sp = shortPath(f.path, env)
            return (
              <div key={f.path} className="qf-ac__artsrow">
                <button className="qf-ac__artsmain" onClick={() => p.onJump(f.itemId)} title={`${f.path}\nShow the latest change in the chat`}>
                  <span className={`qf-ac__artsbadge qf-ac__artsbadge--${f.change}`}>{CHANGE_LABEL[f.change]}</span>
                  <span className="qf-ac__artsname">
                    {sp.name}
                    {sp.dir && <span className="qf-ac__artsdir">{sp.dir}</span>}
                  </span>
                  <span className="qf-ac__artsstat">
                    {f.added > 0 && <span className="qf-ac__plus">+{f.added}</span>}
                    {f.removed > 0 && <span className="qf-ac__minus">−{f.removed}</span>}
                    {f.edits > 1 && <span className="qf-ac__artsedits">{f.edits}×</span>}
                  </span>
                </button>
                {f.change !== 'deleted' && (
                  <button className="qf-ac__artsact" onClick={() => open(f.path)} title="Open the file">
                    Open
                  </button>
                )}
              </div>
            )
          })}
      </div>
      </PathContext.Provider>
    </aside>
  )
}

const EMPTY: Record<Tab, string> = {
  files: 'The agent has not changed any files in this session.',
  pages: 'No pages shown yet. Agents show charts, diagrams and questions with quadflow show.',
  images: 'No images in this session yet: pasted images, screenshots and image files the agent names show here.',
  published: 'Nothing published to claude.ai from this session.',
}
