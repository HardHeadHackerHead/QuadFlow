/**
 * Pinned pages of this chat, at the top of it: a compact strip of chips (pinned pages this session
 * showed). A chip jumps to the page in the chat; its buttons pop it out or unpin it. Collapses to
 * one line; more than fit scroll sideways.
 */
import { useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { ArtifactPage } from '../artifacts/model'
import { Icon } from '../gallery/GalleryParts'
import { flush } from './answers'
import { setPin, usePins } from './pinStore'
import { popOutPage } from './popout'
import { liveSnapshot } from './liveStore'

export function PinnedStrip(p: { ctx: PluginContext; projectRoot: string | null; pages: readonly ArtifactPage[]; onJump: (itemId: string) => void }) {
  const pins = usePins(p.ctx, p.projectRoot)
  const [open, setOpen] = useState(true)
  const list = useMemo(() => {
    const byId = new Map(p.pages.map((x) => [x.id, x]))
    return pins.flatMap((pin) => {
      const pg = byId.get(pin.id)
      return pg ? [{ ...pg, title: pin.title || pg.title }] : []
    })
  }, [pins, p.pages])
  if (!list.length) return null
  const toast = (title: string) => (e: unknown) => p.ctx.notifications.toast({ kind: 'error', title, body: e instanceof Error ? e.message : String(e) })
  return (
    <div className={`qf-ac__pinstrip${open ? '' : ' qf-ac__pinstrip--closed'}`} data-testid="agent-chat-pinned" role="region" aria-label="Pinned pages">
      <button className="qf-ac__pinlabel" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide pinned pages' : 'Show pinned pages'}>
        <Icon name="pin-on" size={11} />
        Pinned
        <span className="qf-ac__pincount">{list.length}</span>
      </button>
      {open && (
        <div className="qf-ac__pinchips">
          {list.map((pg) => (
            <span key={pg.id} className="qf-ac__pinchip" data-testid="pinned-chip" data-page={pg.id}>
              <button className="qf-ac__pinchipmain" onClick={() => p.onJump(pg.itemId)} title={`${pg.title}\nShow it in the chat`}>
                <span className="qf-ac__pinchipicon" aria-hidden>
                  ◧
                </span>
                <span className="qf-ac__pinchiptitle">{pg.title}</span>
                {liveSnapshot(pg.id).revision > 1 && <span className="qf-ac__pinchiplive" title="Updated by the agent" aria-label="live" />}
              </button>
              <button
                className="qf-ac__pinchipbtn"
                onClick={() => {
                  void flush(pg.id)
                  popOutPage(p.ctx, { id: pg.id, title: pg.title, file: pg.file ?? null, projectRoot: p.projectRoot }).catch(toast('Could not pop out the page'))
                }}
                title="Pop out into its own tile"
                aria-label={`Pop out ${pg.title}`}
                data-testid="pinned-popout"
              >
                <Icon name="pop" size={11} />
              </button>
              <button className="qf-ac__pinchipbtn" onClick={() => void setPin(p.ctx, p.projectRoot, pg.id, pg.title, false).catch(toast('Could not unpin'))} title="Unpin" aria-label={`Unpin ${pg.title}`} data-testid="pinned-unpin">
                <Icon name="close" size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
