/**
 * The Artifacts panel: what the session produced (`model.ts`), by kind — files the agent
 * changed, pages it showed, images, pages it published to claude.ai. A row jumps to where it
 * happened in the chat; files can also be opened, published pages followed.
 */
import { useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { openPath } from '../paths/PathLink'
import { resolvePath, type PathEnv } from '../paths/detect'
import type { Artifacts, FileChange } from './model'
import '../styles/artifacts.css'

type Tab = 'files' | 'pages' | 'images' | 'published'

const TABS: { id: Tab; label: string }[] = [
  { id: 'files', label: 'Files' },
  { id: 'pages', label: 'Pages' },
  { id: 'images', label: 'Images' },
  { id: 'published', label: 'Published' },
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

export function ArtifactsPanel(p: ArtifactsPanelProps) {
  const a = p.artifacts
  const counts: Record<Tab, number> = { files: a.files.length, pages: a.pages.length, images: a.images.length, published: a.published.length }
  // Start on the first kind that has something.
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => counts[t.id] > 0)?.id ?? 'files')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') p.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p.onClose])

  const open = (path: string) => {
    const r = p.env ? resolvePath(path, p.env) : null
    if (r) void openPath(p.ctx, r)
  }

  return (
    <aside className="qf-ac__arts" aria-label="Artifacts" data-testid="agent-chat-artifacts">
      <div className="qf-ac__artshead">
        <span className="qf-ac__artstitle">Artifacts</span>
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
      <div className="qf-ac__artsbody">
        {counts[tab] === 0 && <p className="qf-ac__artsempty">{EMPTY[tab]}</p>}

        {tab === 'files' &&
          a.files.map((f) => {
            const sp = shortPath(f.path, p.env)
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

        {tab === 'pages' &&
          a.pages.map((pg) => (
            <div key={pg.id} className="qf-ac__artsrow">
              <button className="qf-ac__artsmain" onClick={() => p.onJump(pg.itemId)} title="Show the page in the chat">
                <span className="qf-ac__artsicon" aria-hidden>
                  ▦
                </span>
                <span className="qf-ac__artsname">{pg.title}</span>
              </button>
            </div>
          ))}

        {tab === 'images' && a.images.length > 0 && (
          <div className="qf-ac__artsgrid">
            {a.images.map((im, i) => (
              <button key={`${im.itemId}:${i}`} className="qf-ac__artsthumb" onClick={() => p.onJump(im.itemId)} title={`${im.label} — show in the chat`}>
                <img src={im.src} alt={im.label} loading="lazy" />
                <span>{im.label}</span>
              </button>
            ))}
          </div>
        )}

        {tab === 'published' &&
          a.published.map((l) => (
            <div key={l.url} className="qf-ac__artsrow">
              <button className="qf-ac__artsmain" onClick={() => p.onJump(l.itemId)} title="Show where it was published">
                <span className="qf-ac__artsicon" aria-hidden>
                  ↗
                </span>
                <span className="qf-ac__artsname">
                  {l.title}
                  <span className="qf-ac__artsdir">{l.url.replace(/^https:\/\//, '')}</span>
                </span>
              </button>
              <a className="qf-ac__artsact" href={l.url} target="_blank" rel="noreferrer noopener" title={l.url}>
                Open
              </a>
            </div>
          ))}
      </div>
    </aside>
  )
}

const EMPTY: Record<Tab, string> = {
  files: 'The agent has not changed any files in this session.',
  pages: 'No pages shown yet. Agents show charts and diagrams with quadflow show.',
  images: 'No images in this session yet.',
  published: 'Nothing published to claude.ai from this session.',
}
