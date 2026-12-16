/**
 * The `page` tile: one page shown with `quadflow show`, popped out of the chat into its own pane
 * (or the flyout). Same card as in the chat (ShownCard, `tile` variant): it stays live (updates
 * and data), its answer is the same answer (answers.ts is shared by every view), and so are its
 * feedback and pin. Without a page (opened from the Tools menu) it offers the project's pinned
 * and recent pages.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { TileProps } from '@quadflow/plugin-api'
import { ChatLookRoot } from '../settings/ChatLookRoot'
import { PathContext, type PathContextValue } from '../paths/context'
import { ShownCard } from './HtmlCard'
import { flyoutPage, onFlyoutPage, pageRefFrom, pageState, setFlyoutPage, type PageRef } from './popout'
import { useRenders } from '../gallery/useRenders'
import { setPin, usePins } from './pinStore'
import { pageTime, selectPages, titleFromId, type GalleryPage } from '../gallery/model'
import { PageGrid } from '../gallery/GalleryParts'
import '../styles/gallery.css'

export default function PageTile(props: TileProps) {
  const { ctx, instance, mode, setState, setTitle } = props
  const own = useMemo(() => pageRefFrom(instance.state), [instance.state])
  const fly = useSyncExternalStore(onFlyoutPage, flyoutPage)
  const [picked, setPicked] = useState<PageRef | null>(null)
  const ref = (mode === 'flyout' ? (fly ?? picked ?? own) : (picked ?? own)) ?? null
  useEffect(() => setTitle(ref ? ref.title : 'Page'), [ref?.title, setTitle])
  const project = ctx.project.current()
  const root = ref?.projectRoot ?? project?.root ?? null
  const paths = useMemo<PathContextValue>(() => ({ ctx, env: { cwd: root ?? '', projectRoot: root, home: null } }), [ctx, root])
  const pick = (r: PageRef) => {
    setPicked(r)
    if (mode === 'flyout') setFlyoutPage(r)
    else setState(pageState(r))
  }
  return (
    <ChatLookRoot ctx={ctx}>
      <div className="qf-ac qf-ac--pagetile" data-testid="agent-chat-page-tile" data-page={ref?.id}>
        <PathContext.Provider value={paths}>
          {ref ? (
            <>
              {mode === 'flyout' || picked || !own ? (
                <div className="qf-ac__ptbar">
                  <button className="qf-ac__bbtn" onClick={() => (setPicked(null), mode === 'flyout' ? setFlyoutPage(null) : setState({}))} title="Choose another page">
                    ← Pages
                  </button>
                </div>
              ) : null}
              <ShownCard key={ref.id} page={{ id: ref.id, title: ref.title, file: ref.file }} variant="tile" />
            </>
          ) : (
            <Picker ctx={ctx} root={root} onPick={pick} />
          )}
        </PathContext.Provider>
      </div>
    </ChatLookRoot>
  )
}

/** Pinned pages first, then the most recent ones. */
function Picker({ ctx, root, onPick }: { ctx: TileProps['ctx']; root: string | null; onPick: (r: PageRef) => void }) {
  const renders = useRenders(ctx, root)
  const pins = usePins(ctx, root)
  const pages = useMemo<GalleryPage[]>(
    () => renders.files.map((f) => ({ id: f.id, title: renders.meta.get(f.id)?.title ?? titleFromId(f.id), at: pageTime(f.id, renders.meta.get(f.id)?.createdAt, f.modifiedAt) })),
    [renders],
  )
  const list = selectPages(pages, { pins }).slice(0, 24)
  const toRef = (g: GalleryPage): PageRef => ({ id: g.id, title: g.title, file: null, projectRoot: root })
  if (!root) return <div className="qf-ac qf-ac--empty"><p>Open a project to see its pages.</p></div>
  return (
    <div className="qf-ac__ptpick">
      <p className="qf-ac__ptpickhead">Choose a page to keep open here. Pages are shown by agents with <code>quadflow show</code>; pop one out from its card in the chat.</p>
      <PageGrid
        pages={list}
        status={renders.status}
        pinned={new Set(pins.map((p) => p.id))}
        env={{ projectRoot: root, home: null }}
        actions={{ onOpen: (g) => onPick(toRef(g)), openLabel: 'Open it here', onPopOut: (g) => onPick(toRef(g)), onPin: (g, on) => void setPin(ctx, root, g.id, g.title, on).catch(() => undefined) }}
        empty={renders.ready ? 'No pages in this project yet.' : 'Loading…'}
      />
    </div>
  )
}
