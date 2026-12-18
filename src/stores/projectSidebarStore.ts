import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { coreJSONStorage } from '../lib/coreStorage'

export type ProjectSortBy = 'name' | 'recent' | 'created'
export type SortDir = 'asc' | 'desc'

interface ProjectSidebarState {
  isOpen: boolean
  isCollapsed: boolean
  width: number
  searchQuery: string
  sortBy: ProjectSortBy
  sortDir: SortDir
  hiddenProjectIds: string[]
  keepTerminalsAlive: boolean
  /** Pinned projects are listed first. */
  pinnedProjectIds: string[]

  toggle: () => void
  open: () => void
  close: () => void
  setWidth: (width: number) => void
  toggleCollapse: () => void
  setSearchQuery: (query: string) => void
  setSortBy: (sortBy: ProjectSortBy) => void
  toggleSortDir: () => void
  hideProject: (id: string) => void
  unhideProject: (id: string) => void
  toggleProjectHidden: (id: string) => void
  setKeepTerminalsAlive: (keep: boolean) => void
  toggleProjectPinned: (id: string) => void
}

const MIN_WIDTH = 180
const MAX_WIDTH = 500
const DEFAULT_WIDTH = 240

export const useProjectSidebarStore = create<ProjectSidebarState>()(
  persist(
    (set) => ({
      isOpen: true,
      isCollapsed: true,
      width: DEFAULT_WIDTH,
      searchQuery: '',
      sortBy: 'recent' as ProjectSortBy,
      sortDir: 'desc' as SortDir,
      hiddenProjectIds: [],
      keepTerminalsAlive: false,
      pinnedProjectIds: [],

      toggle: () => set((s) => ({ isOpen: true, isCollapsed: !s.isCollapsed })),
      open: () => set({ isOpen: true, isCollapsed: false }),
      close: () => set({ isOpen: true, isCollapsed: true }),
      setWidth: (width) => set({ width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width)) }),
      toggleCollapse: () => set((s) => ({ isCollapsed: !s.isCollapsed })),
      setSearchQuery: (searchQuery) => set({ searchQuery }),
      setSortBy: (sortBy) => set({ sortBy }),
      toggleSortDir: () => set((s) => ({ sortDir: s.sortDir === 'asc' ? 'desc' : 'asc' })),
      hideProject: (id) => set((s) => ({
        hiddenProjectIds: s.hiddenProjectIds.includes(id) ? s.hiddenProjectIds : [...s.hiddenProjectIds, id],
      })),
      unhideProject: (id) => set((s) => ({
        hiddenProjectIds: s.hiddenProjectIds.filter((hid) => hid !== id),
      })),
      toggleProjectHidden: (id) => set((s) => ({
        hiddenProjectIds: s.hiddenProjectIds.includes(id)
          ? s.hiddenProjectIds.filter((hid) => hid !== id)
          : [...s.hiddenProjectIds, id],
      })),
      setKeepTerminalsAlive: (keepTerminalsAlive) => set({ keepTerminalsAlive }),
      toggleProjectPinned: (id) => set((s) => ({
        pinnedProjectIds: s.pinnedProjectIds.includes(id)
          ? s.pinnedProjectIds.filter((pid) => pid !== id)
          : [...s.pinnedProjectIds, id],
      })),
    }),
    {
      name: 'quadflow-project-sidebar',
      storage: coreJSONStorage,
      partialize: (state) => ({
        isCollapsed: state.isCollapsed,
        width: state.width,
        pinnedProjectIds: state.pinnedProjectIds,
        sortBy: state.sortBy,
        sortDir: state.sortDir,
        hiddenProjectIds: state.hiddenProjectIds,
        keepTerminalsAlive: state.keepTerminalsAlive,
      }),
      merge: (persisted, current) => ({
        ...current,
        ...(persisted as Partial<ProjectSidebarState>),
        isOpen: true, // Always visible — can only collapse, never hide
      }),
    }
  )
)
