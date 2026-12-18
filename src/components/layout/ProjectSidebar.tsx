import { useCallback, useRef, useEffect, useState } from 'react'
import { shortcut } from '../../lib/platformKeys'
import { useSidebarStore } from '../../stores/sidebarStore'
import { useProjectSidebarStore } from '../../stores/projectSidebarStore'
import { useProjectStore } from '../../stores/projectStore'
import ProjectSection, { ProjectSortButton } from '../sidebar/ProjectSection'
import GlobalWorkspaceSection from '../sidebar/GlobalWorkspaceSection'
import { useAppSettingsStore } from '../../stores/appSettingsStore'
import { useSwitchProject } from '../../hooks/useSwitchProject'

const COLLAPSED_WIDTH = 6

export default function ProjectSidebar() {
  const fileBrowserSide = useSidebarStore(s => s.side)
  const side = fileBrowserSide === 'left' ? 'right' : 'left'

  const {
    isOpen, isCollapsed, width, searchQuery,
    toggleCollapse, setWidth, setSearchQuery,
  } = useProjectSidebarStore()

  const { projects, loadProjects } = useProjectStore()
  const { handleOpenFolder } = useSwitchProject()
  const showGlobalWorkspaces = useAppSettingsStore(s => s.session.showGlobalWorkspaces)

  const [hoveringCollapsed, setHoveringCollapsed] = useState(false)

  // Width resize refs
  const isResizing = useRef(false)
  const startX = useRef(0)
  const startWidth = useRef(0)

  useEffect(() => {
    if (isOpen) loadProjects()
  }, [isOpen, loadProjects])

  // Width resize handler
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isResizing.current = true
    startX.current = e.clientX
    startWidth.current = width
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [width])

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isResizing.current) {
        const delta = side === 'left'
          ? e.clientX - startX.current
          : startX.current - e.clientX
        setWidth(startWidth.current + delta)
      }
    }
    const handleMouseUp = () => {
      if (isResizing.current) {
        isResizing.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [side, setWidth])

  const sideToggle = () => {
    useSidebarStore.getState().setSide(fileBrowserSide === 'left' ? 'right' : 'left')
  }

  if (!isOpen) return null

  // Collapsed state
  if (isCollapsed) {
    return (
      <div
        className={`flex-shrink-0 cursor-pointer transition-all duration-150 ${
          side === 'left' ? 'border-r' : 'border-l'
        } ${
          hoveringCollapsed
            ? 'border-teal-500/60 bg-teal-500/10'
            : 'border-vibe-border/50 bg-transparent'
        }`}
        style={{ width: COLLAPSED_WIDTH, minWidth: COLLAPSED_WIDTH }}
        onClick={toggleCollapse}
        onMouseEnter={() => setHoveringCollapsed(true)}
        onMouseLeave={() => setHoveringCollapsed(false)}
        title={`Expand sidebar (${shortcut('Shift', 'B')})`}
      >
        <div className="h-full flex items-center justify-center">
          <div className={`w-1 h-8 rounded-full transition-colors duration-150 ${
            hoveringCollapsed ? 'bg-teal-500/50' : 'bg-vibe-border/30'
          }`} />
        </div>
      </div>
    )
  }

  const resizeEdge = side === 'left' ? 'right-0' : 'left-0'

  return (
    <div
      className={`relative flex-shrink-0 h-full min-h-0 bg-vibe-bg ${
        side === 'left' ? 'border-r' : 'border-l'
      } border-vibe-border flex flex-col overflow-hidden`}
      style={{
        width,
        minWidth: width,
        transition: isResizing.current ? 'none' : 'width 200ms ease-out',
      }}
    >
      {/* Header */}
      <div className="flex flex-shrink-0 items-center gap-0.5 pb-1.5 pl-3 pr-1.5 pt-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-vibe-muted">Projects</span>
        <span className="ml-1 rounded-full bg-vibe-border/50 px-1.5 text-[10px] text-vibe-muted">{projects.length}</span>
        <div className="flex-1" />
        <ProjectSortButton />
        <HeaderButton onClick={handleOpenFolder} title="Open a folder as a project">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v14m7-7H5" />
        </HeaderButton>
        <HeaderButton onClick={sideToggle} title={`Move to ${side === 'left' ? 'right' : 'left'}`}>
          {side === 'left' ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M5 5l7 7-7 7" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
          )}
        </HeaderButton>
        <HeaderButton onClick={toggleCollapse} title={`Collapse (${shortcut('Shift', 'B')})`}>
          {side === 'left' ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7" />
          )}
        </HeaderButton>
      </div>

      {/* Search */}
      <div className="flex-shrink-0 px-2 pb-1">
        <div className="relative">
          <svg className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vibe-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 115 11a6 6 0 0112 0z" />
          </svg>
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setSearchQuery('') }}
            placeholder="Search projects"
            className="w-full rounded-lg border border-vibe-border bg-vibe-surface py-1.5 pl-7 pr-2 text-xs text-vibe-text placeholder-vibe-muted focus:border-teal-500/50 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <ProjectSection searchQuery={searchQuery} />
        {showGlobalWorkspaces && (
          <div className="max-h-[40%] flex-shrink-0 overflow-y-auto border-t border-vibe-border">
            <GlobalWorkspaceSection searchQuery={searchQuery} />
          </div>
        )}
      </div>

      {/* Width resize handle */}
      <div
        className={`absolute top-0 ${resizeEdge} w-1 h-full cursor-col-resize hover:bg-teal-500/30 active:bg-teal-500/50 transition-colors z-10`}
        onMouseDown={handleResizeStart}
      />
    </div>
  )
}

function HeaderButton({ onClick, title, children }: { onClick(): void; title: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="rounded p-1 text-vibe-muted transition-colors hover:bg-vibe-border/40 hover:text-vibe-text"
    >
      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">{children}</svg>
    </button>
  )
}
