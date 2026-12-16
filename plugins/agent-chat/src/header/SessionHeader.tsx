/**
 * The bar at the top of the chat: status dot (working / needs input / idle), session title
 * (double-click to rename with Claude Code's `/rename`), git branch, pull request, session stats
 * (cost estimate, lines changed), model, context use, and a menu with session actions.
 * Every chip disappears when its record is absent.
 */
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { ChatItem, TranscriptMeta } from '../transcript'
import { formatContext, shortModel } from '../rows/specialFormat'
import { copyText } from '../rows/CopyButton'
import { sessionMarkdown } from '../nav/markdown'
import { foldMode, setFoldMode, useFoldVersion } from '../nav/foldStore'
import { headerChips, STATUS_LABEL, type LiveStatus } from './data'

export interface SessionHeaderProps {
  meta: TranscriptMeta | undefined
  /** Below: only for the live terminal view (absent in a subagent / read-only view). */
  ctx?: PluginContext
  items?: readonly ChatItem[]
  providerId?: string
  sessionId?: string
  cwd?: string
  terminalId?: string
  /** The session file (home-relative), when known. */
  homePath?: () => string | null
  status?: LiveStatus
  /** `/rename` can be typed now (Claude Code, idle); renaming sends it. */
  onRename?: ((name: string) => Promise<boolean>) | null
  /** The Artifacts panel button: how many there are, whether the panel is open. */
  artifacts?: { count: number; open: boolean; onToggle: () => void }
  /** Opens the project Gallery (pages, images and links of every session). */
  onGallery?: () => void
}

export const SessionHeader = memo(function SessionHeader(p: SessionHeaderProps) {
  const { meta } = p
  const [editing, setEditing] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(flashTimer.current), [])
  const say = (t: string) => {
    setFlash(t)
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 1800)
  }
  const live = !!p.ctx
  if (!live && (!meta || (!meta.title && !meta.model && !meta.contextTokens))) return null
  const ctxText = meta ? formatContext(meta.contextTokens, meta.contextWindow) : null
  const pct = meta?.contextTokens && meta.contextWindow ? Math.min(100, Math.round((meta.contextTokens / meta.contextWindow) * 100)) : null
  const chips = headerChips(meta)
  const status = p.status ?? 'unknown'
  const title = meta?.title || 'Untitled session'

  return (
    <div className="qf-ac__header" data-testid="agent-chat-header">
      {live && status !== 'unknown' && <span className={`qf-ac__hstatus qf-ac__hstatus--${status}`} title={STATUS_LABEL[status]} aria-label={STATUS_LABEL[status]} role="status" />}
      {editing && p.onRename ? (
        <TitleEditor
          initial={meta?.title ?? ''}
          onDone={async (name) => {
            setEditing(false)
            if (name !== null && name.trim() && name.trim() !== meta?.title && p.onRename && !(await p.onRename(name))) say('Could not rename now')
          }}
        />
      ) : (
        <span
          className={`qf-ac__htitle${p.onRename ? ' qf-ac__htitle--editable' : ''}`}
          title={p.onRename ? `${title} — double-click to rename` : title}
          onDoubleClick={() => p.onRename && setEditing(true)}
        >
          {title}
        </span>
      )}
      {flash && <span className="qf-ac__hflash">{flash}</span>}
      {chips.branch && (
        <span className="qf-ac__hchip qf-ac__hbranch" title={`Git branch: ${chips.branch}`}>
          <BranchIcon />
          <span className="qf-ac__hchiptext">{chips.branch}</span>
        </span>
      )}
      {chips.pr && (
        <a className="qf-ac__hchip qf-ac__hpr" href={chips.pr.url} target="_blank" rel="noreferrer noopener" title={chips.pr.title}>
          <PrIcon />
          {chips.pr.label}
        </a>
      )}
      {(chips.cost || chips.added || chips.removed) && (
        <span className="qf-ac__hchip qf-ac__hstats" title={chips.statsTitle}>
          {chips.cost && <span>{chips.cost}</span>}
          {chips.cost && (chips.added || chips.removed) ? <span className="qf-ac__hsep">·</span> : null}
          {chips.added ? <span className="qf-ac__plus">+{chips.added.toLocaleString()}</span> : null}
          {chips.removed ? <span className="qf-ac__minus">−{chips.removed.toLocaleString()}</span> : null}
        </span>
      )}
      {meta?.model && (
        <span className="qf-ac__hchip qf-ac__hmodel" title={meta.model}>
          {shortModel(meta.model)}
        </span>
      )}
      {ctxText && meta?.contextTokens && (
        <span className="qf-ac__hchip qf-ac__hctx" title={`Context: ${meta.contextTokens.toLocaleString()} tokens${meta.contextWindow ? ` of ${meta.contextWindow.toLocaleString()}` : ''} (latest request)`}>
          {pct !== null && (
            <span className="qf-ac__hbar" aria-hidden>
              <span style={{ width: `${pct}%` }} />
            </span>
          )}
          {ctxText}
        </span>
      )}
      {p.artifacts && (
        <button
          className={`qf-ac__hartsbtn${p.artifacts.open ? ' qf-ac__hartsbtn--open' : ''}`}
          onClick={p.artifacts.onToggle}
          aria-expanded={p.artifacts.open}
          title="Artifacts: files, pages, images and links this session produced"
          data-testid="agent-chat-artifacts-button"
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M2.5 4.5 8 2l5.5 2.5v7L8 14l-5.5-2.5zM2.5 4.5 8 7l5.5-2.5M8 7v7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          {p.artifacts.count}
        </button>
      )}
      {p.onGallery && (
        <button className="qf-ac__hartsbtn qf-ac__hgallery" onClick={p.onGallery} title="Gallery: pages, images and links of every session of this project" aria-label="Open the gallery" data-testid="agent-chat-gallery-button">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      {live && <HeaderMenu {...p} onRenameStart={p.onRename ? () => setEditing(true) : null} say={say} />}
    </div>
  )
})

function TitleEditor({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [v, setV] = useState(initial)
  const done = useRef(false)
  const finish = (name: string | null) => {
    if (done.current) return
    done.current = true
    onDone(name)
  }
  return (
    <input
      className="qf-ac__htitleinput"
      value={v}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      aria-label="Session name"
      placeholder="Session name"
      maxLength={120}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(v)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(null)
        }
      }}
    />
  )
}

function HeaderMenu(p: SessionHeaderProps & { onRenameStart: (() => void) | null; say: (t: string) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useFoldVersion()
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  const { ctx } = p
  if (!ctx) return null
  const act = (f: () => void | Promise<void>) => () => {
    setOpen(false)
    void Promise.resolve(f()).catch((e: unknown) => p.say(e instanceof Error ? e.message : 'That did not work'))
  }
  const path = p.homePath?.() ?? null
  const expanded = foldMode() === 'open'
  const items: ({ label: string; hint?: string; icon: ReactNode; run: () => void; disabled?: boolean } | 'sep')[] = [
    {
      label: 'Find in conversation',
      hint: 'Ctrl+F',
      icon: <SearchIcon />,
      run: act(() => {
        box.current?.closest('.qf-ac')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))
      }),
    },
    { label: expanded ? 'Collapse finished turns' : 'Expand all turns', icon: <FoldIcon />, run: act(() => setFoldMode(expanded ? 'auto' : 'open')) },
    ...(p.onRenameStart ? [{ label: 'Rename session…', icon: <PenIcon />, run: act(p.onRenameStart) }] : []),
    'sep',
    {
      label: 'Copy as Markdown',
      icon: <CopyIcon />,
      run: act(async () => {
        const md = sessionMarkdown(p.items ?? [], p.meta, { sessionId: p.sessionId, cwd: p.cwd, agent: p.providerId === 'claude-code' ? 'Claude Code' : p.providerId === 'codex' ? 'Codex' : undefined })
        p.say((await copyText(md)) ? 'Copied as Markdown' : 'Could not copy')
      }),
    },
    {
      label: 'Copy session ID',
      icon: <CopyIcon />,
      disabled: !p.sessionId,
      run: act(async () => {
        p.say((await copyText(p.sessionId ?? '')) ? 'Session ID copied' : 'Could not copy')
      }),
    },
    {
      label: 'Show transcript file',
      icon: <FolderIcon />,
      disabled: !path,
      run: act(async () => {
        if (path) await ctx.shell.revealInFileManager(path, 'home')
      }),
    },
    'sep',
    {
      label: 'Open in session browser',
      icon: <ListIcon />,
      disabled: !p.sessionId,
      run: act(async () => {
        await ctx.ui.openTile('chat', { state: { browse: { providerId: p.providerId ?? '', sessionId: p.sessionId ?? '', cwd: p.cwd ?? '', title: p.meta?.title ?? null } }, placement: 'split-active' })
      }),
    },
    ...(p.terminalId
      ? [
          {
            label: 'Show the terminal beside',
            icon: <TermIcon />,
            run: act(() => ctx.ui.showTerminalView({ terminalId: p.terminalId!, viewId: 'chat', layout: 'split' })),
          },
        ]
      : []),
  ]
  return (
    <div className="qf-ac__hmenuwrap" ref={box}>
      <button className={`qf-ac__hmenubtn${open ? ' qf-ac__hmenubtn--open' : ''}`} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title="Session actions" data-testid="agent-chat-header-menu">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
          <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="qf-ac__hmenu" role="menu">
          {items.map((it, i) =>
            it === 'sep' ? (
              <div key={`s${i}`} className="qf-ac__hmenusep" role="separator" />
            ) : (
              <button key={it.label} role="menuitem" className="qf-ac__hmenuitem" onClick={it.run} disabled={it.disabled}>
                <span className="qf-ac__hmenuicon">{it.icon}</span>
                <span className="qf-ac__hmenulabel">{it.label}</span>
                {it.hint && <kbd>{it.hint}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}

const I = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const BranchIcon = () => <I d="M5 3v7M5 10a2 2 0 1 0 0 .01M5 3a1.5 1.5 0 1 0 0 .01M11 4.5a1.5 1.5 0 1 0 0 .01M11 6v.5A2.5 2.5 0 0 1 8.5 9H6.5" />
const PrIcon = () => <I d="M4.5 3.5v9M4.5 3.5a1.5 1.5 0 1 0 0 .01M4.5 12.5a1.5 1.5 0 1 0 0 .01M11.5 12.5a1.5 1.5 0 1 0 0 .01M11.5 11V6.5A2 2 0 0 0 9.5 4.5H7m1.5-1.5L7 4.5 8.5 6" />
const SearchIcon = () => <I d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm3.3-1.2L13.5 13.5" />
const FoldIcon = () => <I d="M3 5h10M3 8h10M3 11h6" />
const PenIcon = () => <I d="M3 13l1-3.5 6.5-6.5 2.5 2.5L6.5 12zM9.5 4l2.5 2.5" />
const CopyIcon = () => <I d="M5.5 5.5h7v7h-7zM3.5 10.5v-7h7" />
const FolderIcon = () => <I d="M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z" />
const ListIcon = () => <I d="M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.5 4.5h.5M2.5 8h.5M2.5 11.5h.5" />
const TermIcon = () => <I d="M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8.5 10.5H11" />
