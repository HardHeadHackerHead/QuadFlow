import { useCallback, useEffect, useRef } from 'react'
import { TerminalState } from '../../types'
import { useTerminalStore } from '../../stores/terminalStore'
import { useAppSettingsStore } from '../../stores/appSettingsStore'
import TerminalView from '../terminal/TerminalView'
import TerminalAgentOverlay from '../../agents/TerminalAgentOverlay'
import TerminalPluginView from './TerminalPluginView'
import { terminalViewOf, updateTerminalView, useTerminalViews } from '../../plugins/terminalViews'

interface TerminalTileContentProps {
  terminal: TerminalState
}

const MIN_SPLIT = 0.15
const MAX_SPLIT = 0.85

export default function TerminalTileContent({ terminal }: TerminalTileContentProps) {
  const { activeTerminalId, setActiveTerminal, setTerminalAttention, promoteToMain } = useTerminalStore()
  const clickToPromote = useAppSettingsStore((s) => s.toolbar.clickToPromote)
  const isActive = activeTerminalId === terminal.id

  // Plugin terminal view (API 1.5): shown instead of, or beside, the terminal.
  const views = useTerminalViews(terminal.agent?.providerId)
  const viewState = terminalViewOf(terminal)
  const entry = viewState.view ? views.find((v) => v.key === viewState.view) ?? null : null
  const layout = entry ? viewState.layout : null
  const viewResumes = !!entry?.view.handlesResume
  const split = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, viewState.split ?? 0.5))

  const termBoxRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)

  // Covered by a view: give up keyboard focus so typing does not go to the hidden terminal.
  useEffect(() => {
    if (layout !== 'replace') return
    const el = document.activeElement
    if (el instanceof HTMLElement && termBoxRef.current?.contains(el)) el.blur()
  }, [layout])

  const handleFocus = () => {
    setActiveTerminal(terminal.id)
    if (terminal.needsAttention) {
      setTerminalAttention(terminal.id, false)
    }
    if (clickToPromote) {
      promoteToMain(terminal.id)
    }
  }

  // Drag the divider of the split layout.
  const onDividerDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const row = rowRef.current
      if (!row) return
      const rect = row.getBoundingClientRect()
      let last = split
      const move = (ev: MouseEvent) => {
        last = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, (ev.clientX - rect.left) / rect.width))
        row.style.setProperty('--qf-term-split', `${last * 100}%`)
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        document.body.style.cursor = ''
        updateTerminalView(terminal.id, { split: last })
      }
      document.body.style.cursor = 'col-resize'
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    },
    [split, terminal.id],
  )

  return (
    <div
      className={`h-full w-full flex flex-col overflow-hidden rounded-b-lg border-x border-b transition-colors relative ${
        isActive
          ? 'border-vibe-primary'
          : 'border-vibe-border'
      }`}
      onClick={handleFocus}
      data-qf-terminal-tile={terminal.id}
    >
      <div
        ref={rowRef}
        className="flex-1 min-h-0 flex relative"
        style={{ ['--qf-term-split' as string]: `${split * 100}%` }}
      >
        {/* The terminal stays mounted (and keeps its size) while a view covers it. */}
        <div
          ref={termBoxRef}
          data-terminal-pane
          className={`bg-[rgb(var(--qf-term-bg))] min-h-0 min-w-0 ${
            layout === 'replace' ? 'absolute inset-0 invisible' : layout === 'split' ? 'relative' : 'relative flex-1'
          }`}
          style={layout === 'split' ? { flex: '0 0 var(--qf-term-split)' } : undefined}
          aria-hidden={layout === 'replace' ? true : undefined}
        >
          <TerminalView terminalId={terminal.id} />
          {/* A view that resumes the agent itself: the Resume card covers only the terminal. */}
          {viewResumes && layout === 'split' && <TerminalAgentOverlay terminal={terminal} />}
        </div>
        {layout === 'split' && (
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize"
            onMouseDown={onDividerDown}
            className="w-1 flex-shrink-0 cursor-col-resize bg-vibe-border hover:bg-vibe-primary/60 transition-colors"
          />
        )}
        {entry && (
          <div
            data-terminal-view={entry.key}
            className={`min-h-0 min-w-0 bg-vibe-bg ${layout === 'replace' ? 'absolute inset-0' : 'flex-1 relative'}`}
          >
            <TerminalPluginView terminal={terminal} entry={entry} visible />
          </div>
        )}
        {/* Over the whole tile, view included: until the agent is resumed or relaunched there is
            nothing for a view to talk to (unless the view offers resuming itself). */}
        {!viewResumes && <TerminalAgentOverlay terminal={terminal} focusTerminal={layout !== 'replace'} />}
      </div>
    </div>
  )
}
