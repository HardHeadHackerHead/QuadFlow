import { useCallback, useRef, useEffect, useState, useMemo, type RefObject } from 'react'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { useProjectSidebarStore, type ProjectSortBy } from '../../stores/projectSidebarStore'
import { useProjectStore } from '../../stores/projectStore'
import { useTerminalStore } from '../../stores/terminalStore'
import { useSwitchProject } from '../../hooks/useSwitchProject'
import { relativeTime } from '../../lib/timeUtils'
import { terminalApi } from '../../lib/tauri-api'
import { getLiveTerminalCountsByProject } from '../../lib/appData'
import type { Project } from '../../types'
import { attentionFor, attentionText, useProjectAttentionStore } from '../../lib/projectAttention'
import WorkspaceStrip from './WorkspaceStrip'
import { TopLayer } from '../common/TopLayer'
import type { ProjectAttention } from '../../generated/bindings'

const SORT_LABELS: Record<ProjectSortBy, string> = {
  name: 'Name',
  recent: 'Recent',
  created: 'Created',
}
const SORT_CYCLE: ProjectSortBy[] = ['recent', 'name', 'created']

/** Sort button for the sidebar header: click cycles Recent → Name → Created; right-click flips the direction. */
export function ProjectSortButton() {
  const { sortBy, setSortBy, sortDir, toggleSortDir } = useProjectSidebarStore()
  return (
    <button
      type="button"
      onClick={() => setSortBy(SORT_CYCLE[(SORT_CYCLE.indexOf(sortBy) + 1) % SORT_CYCLE.length])}
      onContextMenu={(e) => { e.preventDefault(); toggleSortDir() }}
      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-vibe-muted transition-colors hover:bg-vibe-border/40 hover:text-vibe-text"
      title={`Sorted by ${SORT_LABELS[sortBy].toLowerCase()} (${sortDir === 'asc' ? 'ascending' : 'descending'}). Click to change, right-click to reverse.`}
    >
      {SORT_LABELS[sortBy]}
      <svg className={`h-3 w-3 transition-transform ${sortDir === 'asc' ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    </button>
  )
}

// ---- project identity: a color and initials derived from the name ----

function hashOf(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** A stable accent color per project (hue from its name). */
export function projectAccent(name: string): string {
  return `hsl(${hashOf(name) % 360} 70% 58%)`
}

function initials(name: string): string {
  const words = name.split(/[\s_.-]+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)
  return letters.toUpperCase()
}

/** The folder a project lives in, with the home folder shortened to ~. */
function parentPath(dir: string): string {
  const norm = dir.replace(/[\\/]+$/, '')
  const parent = norm.slice(0, Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/')))
  return parent.replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~').replace(/^\/(?:Users|home)\/[^/]+/, '~') || parent
}

function ProjectAvatar({ name, size = 28 }: { name: string; size?: number }) {
  const h = hashOf(name) % 360
  return (
    <span
      aria-hidden
      className="flex flex-shrink-0 items-center justify-center rounded-lg font-bold text-white shadow-sm"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        background: `linear-gradient(135deg, hsl(${h} 72% 56%), hsl(${(h + 40) % 360} 68% 42%))`,
        textShadow: '0 1px 2px rgba(0,0,0,0.35)',
      }}
    >
      {initials(name)}
    </span>
  )
}

interface ProjectRowProps {
  project: Project
  isActive: boolean
  isHidden: boolean
  isPinned: boolean
  isSwitching: boolean
  termCount: number
  needsAttention: boolean
  /** Live attention items of this project (plugin API 1.11): e.g. an agent waiting for an answer. */
  waiting: ProjectAttention[]
  renamingId: string | null
  renameValue: string
  renameRef: RefObject<HTMLInputElement>
  setRenameValue: (v: string) => void
  handleRename: () => void
  setRenamingId: (id: string | null) => void
  handleSwitch: (project: Project) => void
  setContextMenu: (menu: { x: number; y: number; projectId: string } | null) => void
}

function StatusBadges({ project, termCount, needsAttention, waiting, showTime }: { project: Project; termCount: number; needsAttention: boolean; waiting: ProjectAttention[]; showTime: boolean }) {
  return (
    <div className="flex flex-shrink-0 items-center gap-1">
      {waiting.length > 0 && (
        <span
          className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-amber-300 animate-pulse"
          title={waiting.map(attentionText).join('\n')}
          data-testid="project-attention-badge"
          data-project-id={project.id}
        >
          <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {waiting.length > 1 ? waiting.length : 'waiting'}
        </span>
      )}
      {needsAttention && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-orange-400 animate-pulse" title="Waiting for input" />}
      {termCount > 0 ? (
        <span
          className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-px text-[10px] font-medium text-emerald-300"
          title={`${termCount} terminal${termCount !== 1 ? 's' : ''} running`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          {termCount}
        </span>
      ) : (
        showTime && <span className="whitespace-nowrap text-[10px] text-vibe-muted">{relativeTime(project.updatedAt)}</span>
      )}
    </div>
  )
}

function ProjectRow({
  project, isActive, isHidden, isPinned, isSwitching, termCount, needsAttention, waiting,
  renamingId, renameValue, renameRef, setRenameValue, handleRename, setRenamingId,
  handleSwitch, setContextMenu,
}: ProjectRowProps) {
  const accent = projectAccent(project.name)
  const renaming = renamingId === project.id
  const nameEl = renaming ? (
    <input
      ref={renameRef}
      type="text"
      value={renameValue}
      onChange={e => setRenameValue(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') handleRename()
        if (e.key === 'Escape') setRenamingId(null)
      }}
      onBlur={handleRename}
      onClick={e => e.stopPropagation()}
      className="w-full rounded border border-vibe-border bg-vibe-bg px-1.5 py-0.5 text-xs text-vibe-text focus:outline-none"
    />
  ) : (
    <span className={`truncate text-[13px] font-medium ${isActive ? 'text-vibe-text' : 'text-vibe-text/90'}`}>{project.name}</span>
  )
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, projectId: project.id })
  }

  if (isActive) {
    return (
      <div
        className="relative mx-2 mb-2 overflow-hidden rounded-xl border p-2.5"
        style={{
          borderColor: `color-mix(in srgb, ${accent} 40%, transparent)`,
          background: `linear-gradient(160deg, color-mix(in srgb, ${accent} 16%, rgb(var(--qf-surface))), rgb(var(--qf-surface)) 70%)`,
        }}
        onContextMenu={onContextMenu}
        data-testid="active-project-card"
        data-project-id={project.id}
      >
        <div className="flex items-center gap-2.5">
          <ProjectAvatar name={project.name} size={34} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {nameEl}
              {isPinned && <PinGlyph />}
            </div>
            <div className="truncate text-[10px] text-vibe-muted" title={project.workingDirectory}>{parentPath(project.workingDirectory)}</div>
          </div>
          <StatusBadges project={project} termCount={termCount} needsAttention={needsAttention} waiting={waiting} showTime={false} />
        </div>
        <div className="mt-2 border-t border-vibe-border/60 pt-2">
          <WorkspaceStrip accent={accent} />
        </div>
      </div>
    )
  }

  return (
    <div
      className={`group mx-2 flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-vibe-border/30 ${
        isHidden ? 'opacity-50' : ''
      } ${isSwitching ? 'pointer-events-none opacity-50' : ''}`}
      onClick={() => handleSwitch(project)}
      onContextMenu={onContextMenu}
      title={project.workingDirectory}
      data-project-id={project.id}
    >
      <ProjectAvatar name={project.name} size={26} />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {nameEl}
        {isPinned && <PinGlyph />}
      </div>
      <StatusBadges project={project} termCount={termCount} needsAttention={needsAttention} waiting={waiting} showTime />
    </div>
  )
}

function PinGlyph() {
  return (
    <svg className="h-3 w-3 flex-shrink-0 text-vibe-muted" viewBox="0 0 24 24" fill="currentColor" aria-label="Pinned">
      <path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z" />
    </svg>
  )
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-vibe-muted/80">{children}</div>
}

interface ProjectSectionProps {
  searchQuery: string
}

export default function ProjectSection({ searchQuery }: ProjectSectionProps) {
  const {
    sortBy, sortDir,
    hiddenProjectIds, pinnedProjectIds, keepTerminalsAlive,
    toggleProjectHidden, toggleProjectPinned, setKeepTerminalsAlive,
  } = useProjectSidebarStore()

  const { projects, activeProject, loadProjects, deleteProject, updateProject, touchProject } = useProjectStore()
  const terminals = useTerminalStore(s => s.terminals)
  const { switchToProject } = useSwitchProject()
  const attention = useProjectAttentionStore((s) => s.items)

  // Per-project terminal counts from the Rust backend (all live PTYs, not just active project)
  const [projectTerminalCounts, setProjectTerminalCounts] = useState<Record<string, number>>({})
  const prevCountsRef = useRef<Record<string, number>>({})

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const livePtys = await terminalApi.list()
        const liveIds = livePtys.map(p => p.id)
        const counts = await getLiveTerminalCountsByProject(liveIds)
        if (cancelled) return

        // Detect projects that went from 0 terminals → >0 terminals and bump their updatedAt
        const prev = prevCountsRef.current
        for (const projectId of Object.keys(counts)) {
          if ((counts[projectId] || 0) > 0 && (prev[projectId] || 0) === 0) {
            touchProject(projectId)
          }
        }
        prevCountsRef.current = counts

        setProjectTerminalCounts(counts)
      } catch {
        // ignore
      }
    }
    poll()
    const interval = setInterval(poll, 3000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [])

  // Also refresh counts when the active project's terminals change
  useEffect(() => {
    let cancelled = false
    const refresh = async () => {
      try {
        const livePtys = await terminalApi.list()
        const liveIds = livePtys.map(p => p.id)
        const counts = await getLiveTerminalCountsByProject(liveIds)
        if (!cancelled) setProjectTerminalCounts(counts)
      } catch {
        // ignore
      }
    }
    refresh()
    return () => { cancelled = true }
  }, [terminals])

  const activeNeedsAttention = useMemo(() => {
    let any = false
    terminals.forEach(t => { if (t.needsAttention) any = true })
    return any
  }, [terminals])

  const [showHidden, setShowHidden] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; projectId: string } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const renameRef = useRef<HTMLInputElement>(null)

  useEffect(() => { loadProjects() }, [loadProjects])

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [contextMenu])

  useEffect(() => {
    if (renamingId && renameRef.current) {
      renameRef.current.focus()
      renameRef.current.select()
    }
  }, [renamingId])

  const { activeShown, pinnedProjects, otherProjects, hiddenProjects } = useMemo(() => {
    const sortList = (list: typeof projects) => [...list].sort((a, b) => {
      let cmp = 0
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name)
      else if (sortBy === 'recent') cmp = b.updatedAt - a.updatedAt
      else if (sortBy === 'created') cmp = b.createdAt - a.createdAt
      return sortDir === 'asc' ? -cmp : cmp
    })

    let searchFiltered = projects
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      searchFiltered = searchFiltered.filter(p =>
        p.name.toLowerCase().includes(q) ||
        p.workingDirectory.toLowerCase().includes(q)
      )
    }

    const visible = searchFiltered.filter(p => !hiddenProjectIds.includes(p.id) && p.id !== activeProject?.id)
    return {
      activeShown: activeProject ? searchFiltered.find(p => p.id === activeProject.id) ?? null : null,
      pinnedProjects: sortList(visible.filter(p => pinnedProjectIds.includes(p.id))),
      otherProjects: sortList(visible.filter(p => !pinnedProjectIds.includes(p.id))),
      hiddenProjects: sortList(searchFiltered.filter(p => hiddenProjectIds.includes(p.id) && p.id !== activeProject?.id)),
    }
  }, [projects, activeProject, hiddenProjectIds, pinnedProjectIds, searchQuery, sortBy, sortDir])

  const handleSwitch = async (project: typeof projects[0]) => {
    if (project.id === activeProject?.id) return
    setSwitchingId(project.id)
    try { await switchToProject(project) } finally { setSwitchingId(null) }
  }

  const handleRename = useCallback(async () => {
    if (renamingId && renameValue.trim()) {
      await updateProject(renamingId, { name: renameValue.trim() })
    }
    setRenamingId(null)
  }, [renamingId, renameValue, updateProject])

  const row = (project: Project, isHidden = false) => (
    <ProjectRow
      key={project.id}
      project={project}
      isActive={project.id === activeProject?.id}
      isHidden={isHidden}
      isPinned={pinnedProjectIds.includes(project.id)}
      isSwitching={switchingId === project.id}
      termCount={projectTerminalCounts[project.id] || 0}
      needsAttention={project.id === activeProject?.id && activeNeedsAttention}
      waiting={attentionFor(attention, project.id)}
      renamingId={renamingId}
      renameValue={renameValue}
      renameRef={renameRef}
      setRenameValue={setRenameValue}
      handleRename={handleRename}
      setRenamingId={setRenamingId}
      handleSwitch={handleSwitch}
      setContextMenu={setContextMenu}
    />
  )
  const nothing = !activeShown && pinnedProjects.length === 0 && otherProjects.length === 0 && hiddenProjects.length === 0

  return (
    <>
      <div className="flex-1 overflow-y-auto pb-2 pt-2" data-testid="project-list">
        {activeShown && row(activeShown)}

        {pinnedProjects.length > 0 && (
          <>
            <GroupLabel>Pinned</GroupLabel>
            {pinnedProjects.map(p => row(p))}
          </>
        )}

        {otherProjects.length > 0 && (
          <>
            {(pinnedProjects.length > 0 || activeShown) && <GroupLabel>{sortBy === 'recent' ? 'Recent' : 'Other projects'}</GroupLabel>}
            {otherProjects.map(p => row(p))}
          </>
        )}

        {nothing && (
          <div className="px-3 py-6 text-center text-xs text-vibe-muted">
            {searchQuery ? 'No matching projects' : 'No projects yet — open a folder to start'}
          </div>
        )}

        {hiddenProjects.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowHidden(!showHidden)}
              className="mx-2 mt-2 flex items-center gap-1.5 rounded px-2 py-1 text-left text-[10px] text-vibe-muted transition-colors hover:bg-vibe-border/20"
            >
              <svg className={`h-3 w-3 flex-shrink-0 transition-transform ${showHidden ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
              Hidden ({hiddenProjects.length})
            </button>
            {showHidden && hiddenProjects.map(p => row(p, true))}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex-shrink-0 border-t border-vibe-border px-3 py-2">
        <button
          type="button"
          role="switch"
          aria-checked={keepTerminalsAlive}
          onClick={() => setKeepTerminalsAlive(!keepTerminalsAlive)}
          className="flex w-full items-center gap-2 text-left"
          title="Keep terminals alive when switching projects"
        >
          <span className={`relative h-3.5 w-6 flex-shrink-0 rounded-full transition-colors ${keepTerminalsAlive ? 'bg-teal-500' : 'bg-vibe-border'}`}>
            <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all ${keepTerminalsAlive ? 'left-3' : 'left-0.5'}`} />
          </span>
          <span className="truncate text-[11px] text-vibe-muted">Keep terminals running</span>
        </button>
      </div>

      {/* Context menu */}
      {contextMenu && (
        <TopLayer>
        <div
          data-qf-menu
          className="fixed bg-vibe-surface border border-vibe-border rounded-lg shadow-xl z-[100] py-1 min-w-[150px]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="w-full px-3 py-1 text-xs text-left text-vibe-text hover:bg-vibe-border/50 transition-colors"
            onClick={() => { toggleProjectPinned(contextMenu.projectId); setContextMenu(null) }}
          >
            {pinnedProjectIds.includes(contextMenu.projectId) ? 'Unpin' : 'Pin to top'}
          </button>
          <button
            className="w-full px-3 py-1 text-xs text-left text-vibe-text hover:bg-vibe-border/50 transition-colors"
            onClick={() => {
              const p = projects.find(p => p.id === contextMenu.projectId)
              if (p) { setRenamingId(p.id); setRenameValue(p.name) }
              setContextMenu(null)
            }}
          >
            Rename
          </button>
          <button
            className="w-full px-3 py-1 text-xs text-left text-vibe-text hover:bg-vibe-border/50 transition-colors"
            onClick={() => { toggleProjectHidden(contextMenu.projectId); setContextMenu(null) }}
          >
            {hiddenProjectIds.includes(contextMenu.projectId) ? 'Unhide' : 'Hide'}
          </button>
          <button
            className="w-full px-3 py-1 text-xs text-left text-vibe-text hover:bg-vibe-border/50 transition-colors"
            onClick={async () => {
              const p = projects.find(p => p.id === contextMenu.projectId)
              if (p) { try { await revealItemInDir(p.workingDirectory) } catch (err) { console.error('Open in Explorer failed:', err) } }
              setContextMenu(null)
            }}
          >
            Open in Explorer
          </button>
          <div className="border-t border-vibe-border my-0.5" />
          <button
            className={`w-full px-3 py-1 text-xs text-left transition-colors ${contextMenu.projectId === activeProject?.id ? 'text-vibe-muted cursor-not-allowed' : 'text-red-400 hover:bg-red-500/10'}`}
            disabled={contextMenu.projectId === activeProject?.id}
            onClick={async () => {
              const p = projects.find(p => p.id === contextMenu.projectId)
              if (p && p.id !== activeProject?.id) { await deleteProject(p.id) }
              setContextMenu(null)
            }}
          >
            {contextMenu.projectId === activeProject?.id ? 'Remove (active)' : 'Remove'}
          </button>
        </div>
        </TopLayer>
      )}
    </>
  )
}
