/**
 * The project Gallery (`gallery` tile, pane or flyout): the pages, images and published links of
 * every agent session of the current project, with the cards of the Artifacts panel. Pages come
 * from the renders folder (all of them, pinned first); which session showed them, and the images
 * and links, from the project's gallery index (written by the chats; "Scan sessions" reads the
 * ones no chat has shown since). A page opens in a preview (answers work there), pops out into its
 * own tile, or opens in its chat (the session, read-only, scrolled to it).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PluginContext, TileProps } from '@quadflow/plugin-api'
import { useOverlay } from '@quadflow/ui'
import { ChatLookRoot } from '../settings/ChatLookRoot'
import { PathContext, type PathContextValue } from '../paths/context'
import { ShownCard } from '../show/HtmlCard'
import { flush, requestFocus } from '../show/answers'
import { setPin, usePins } from '../show/pinStore'
import { popOutPage } from '../show/popout'
import { ImageGrid, LinkList, PageFilters, PageGrid, Icon, type PageActions } from './GalleryParts'
import { NO_STATUS, pageTime, selectPages, titleFromId, type GalleryPage, type PageFilter, type SessionRef } from './model'
import { indexImages, indexLinks, withSessions } from './projectIndex'
import { scanSessions, useProjectIndex, type ScanProgress } from './indexStore'
import { useRenders } from './useRenders'
import '../styles/gallery.css'

type Tab = 'pages' | 'images' | 'published'

export default function GalleryTile(props: TileProps) {
  const { ctx } = props
  const [project, setProject] = useState(() => ctx.project.current())
  useEffect(() => ctx.project.onDidChange(setProject), [ctx])
  useEffect(() => props.setTitle('Gallery'), [props.setTitle])
  return (
    <ChatLookRoot ctx={ctx}>
      {project ? (
        <Gallery key={project.root} ctx={ctx} root={project.root} name={project.name ?? project.root} compact={props.mode === 'flyout'} />
      ) : (
        <div className="qf-ac qf-ac--empty" data-testid="agent-chat-gallery">
          <p>Open a project to see its gallery.</p>
        </div>
      )}
    </ChatLookRoot>
  )
}

function Gallery({ ctx, root, name, compact }: { ctx: PluginContext; root: string; name: string; compact: boolean }) {
  const [tab, setTab] = useState<Tab>('pages')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<PageFilter>('all')
  const [preview, setPreview] = useState<GalleryPage | null>(null)
  const [scan, setScan] = useState<ScanProgress | null>(null)
  const scanRef = useRef<{ stop: () => void } | null>(null)
  const renders = useRenders(ctx, root)
  const index = useProjectIndex(ctx, root)
  const pins = usePins(ctx, root)
  const pinned = useMemo(() => new Set(pins.map((p) => p.id)), [pins])
  const paths = useMemo<PathContextValue>(() => ({ ctx, env: { cwd: root, projectRoot: root, home: null } }), [ctx, root])

  const pages = useMemo<GalleryPage[]>(() => {
    const list = renders.files.map((f) => {
      const m = renders.meta.get(f.id)
      return { id: f.id, title: m?.title ?? titleFromId(f.id), at: pageTime(f.id, m?.createdAt, f.modifiedAt), file: null }
    })
    return index ? withSessions(list, index) : list
  }, [renders, index])
  const images = useMemo(() => (index ? indexImages(index) : []), [index])
  const links = useMemo(() => (index ? indexLinks(index) : []), [index])
  const statusOf = (id: string) => renders.status.get(id) ?? NO_STATUS
  const shown = selectPages(pages, { q, filter, pins, status: statusOf })
  const counts = {
    all: pages.length,
    pinned: pages.filter((x) => pinned.has(x.id)).length,
    asks: pages.filter((x) => statusOf(x.id).answer !== 'none' || statusOf(x.id).waiting).length,
    live: pages.filter((x) => statusOf(x.id).live).length,
  }

  // Sessions no chat has recorded yet: scan them once when the gallery opens (newest first).
  useEffect(() => {
    if (!index) return
    const s = scanSessions(ctx, root, setScan)
    scanRef.current = s
    return () => s.stop()
    // Once per gallery (the index changes as the scan records sessions).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, root, !!index])

  const toast = (title: string) => (e: unknown) => ctx.notifications.toast({ kind: 'error', title, body: e instanceof Error ? e.message : String(e) })
  const openChat = (s: SessionRef, focusId: string | null) => {
    if (focusId) requestFocus(focusId)
    ctx.ui
      .openTile('chat', { state: { browse: { providerId: s.providerId, sessionId: s.sessionId, cwd: root, title: s.title } }, placement: 'split-active' })
      .catch(toast('Could not open the chat'))
  }
  const actions: PageActions = {
    onOpen: (p) => setPreview(p),
    openLabel: 'Open it',
    onPopOut: (p) => {
      void flush(p.id)
      popOutPage(ctx, { id: p.id, title: p.title, file: p.file ?? null, projectRoot: root }).catch(toast('Could not pop out the page'))
    },
    onPin: (p, on) => void setPin(ctx, root, p.id, p.title, on).catch(toast('Could not save the pin')),
    onJump: (p) => p.session && openChat(p.session, p.id),
  }

  const tabs: { id: Tab; label: string; n: number }[] = [
    { id: 'pages', label: 'Pages', n: pages.length },
    { id: 'images', label: 'Images', n: images.length },
    { id: 'published', label: 'Published', n: links.length },
  ]
  return (
    <div className={`qf-ac qf-ac--gallery${compact ? ' qf-ac--gallery-compact' : ''}`} data-testid="agent-chat-gallery">
      <div className="qf-ac__galhead">
        <span className="qf-ac__galtitle">
          <Icon name="grid" size={14} />
          Gallery
          <span className="qf-ac__galsub" title={root}>
            {name}
          </span>
        </span>
        {scan?.running && (
          <span className="qf-ac__galscan" role="status" data-testid="gallery-scan">
            Reading sessions {scan.done}/{scan.total}…
            <button className="qf-ac__gact qf-ac__gact--text" onClick={() => scanRef.current?.stop()}>
              Stop
            </button>
          </span>
        )}
        <span className="qf-ac__galtabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`qf-ac__artstab${tab === t.id ? ' qf-ac__artstab--on' : ''}`} onClick={() => setTab(t.id)} data-testid={`gallery-tab-${t.id}`}>
              {t.label}
              <span className="qf-ac__artscount">{t.n}</span>
            </button>
          ))}
        </span>
      </div>
      <PathContext.Provider value={paths}>
        <div className="qf-ac__galbody">
          {tab === 'pages' && (
            <>
              <PageFilters q={q} onQ={setQ} filter={filter} onFilter={setFilter} counts={counts} />
              <PageGrid
                pages={shown}
                status={renders.status}
                pinned={pinned}
                env={{ projectRoot: root, home: null }}
                actions={actions}
                empty={!renders.ready ? 'Loading…' : pages.length ? 'No page matches.' : 'No pages in this project yet. Agents show charts, diagrams and questions with quadflow show.'}
              />
            </>
          )}
          {tab === 'images' && (
            <ImageGrid
              ctx={ctx}
              env={paths.env}
              images={images}
              showSession
              onJump={(im) => im.session && openChat(im.session, null)}
              jumpLabel="Open its chat"
              empty={index ? 'No images yet: pasted images, screenshots and image files agents name in their replies show here.' : 'Loading…'}
            />
          )}
          {tab === 'published' && <LinkList links={links} showSession onJump={(l) => l.session && openChat(l.session, null)} empty={index ? 'Nothing published to claude.ai from this project’s sessions.' : 'Loading…'} />}
        </div>
        {preview && <Preview page={preview} onClose={() => setPreview(null)} actions={actions} pinned={pinned.has(preview.id)} />}
      </PathContext.Provider>
    </div>
  )
}

/** A page opened from the gallery: the card as in a popped-out tile, in an overlay. */
function Preview({ page, onClose, actions }: { page: GalleryPage; onClose: () => void; actions: PageActions; pinned: boolean }) {
  useOverlay(undefined, true)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const root = document.querySelector('.qf-ac--gallery') as HTMLElement | null
  return createPortal(
    <div className="qf-ac__htmloverlay qf-ac__galpreview" onClick={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-label={page.title} data-testid="gallery-preview">
      <div className="qf-ac__galpreviewbox" style={root ? lookVars(root) : undefined} data-ac-mode={root?.closest('[data-ac-mode]')?.getAttribute('data-ac-mode') ?? undefined}>
        <div className="qf-ac__galpreviewbar">
          {page.session && (
            <button className="qf-ac__htmlbtn" onClick={() => (onClose(), actions.onJump?.(page))}>
              <Icon name="chat" /> Open its chat
            </button>
          )}
          <button className="qf-ac__htmlbtn" onClick={() => (onClose(), actions.onPopOut(page))}>
            <Icon name="pop" /> Pop out
          </button>
          <button className="qf-ac__htmlbtn qf-ac__htmlbtn--icon" onClick={onClose} aria-label="Close" title="Close (Esc)">
            ✕
          </button>
        </div>
        <ShownCard page={{ id: page.id, title: page.title, file: page.file ?? null }} variant="tile" />
      </div>
    </div>,
    document.body,
  )
}

/** The chat look's variables, for the overlay rendered outside the tile. */
function lookVars(el: HTMLElement): Record<string, string> {
  const cs = getComputedStyle(el)
  const v: Record<string, string> = {}
  for (const k of ['--qf-bg-elevated', '--qf-surface', '--qf-border', '--qf-text', '--qf-text-muted', '--qf-primary', '--ac-font', '--ac-mono', '--ac-font-size']) {
    const x = cs.getPropertyValue(k).trim()
    if (x) v[k] = x
  }
  return v
}
