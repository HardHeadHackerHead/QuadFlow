/**
 * Project attention items (plugin API 1.11, `notifications.projectAttention`): something in a
 * project waits for the user, e.g. an agent waiting for an answer. Items are set by plugins (from
 * their UI or a CLI-mode sidecar) and live in the core (`domains::app::attention`); this module
 * keeps the live list for the sidebar badges and announces a new item in a project that is not
 * open (`ProjectAttentionToasts`: **Go there** switches to it, then runs the item's action
 * command). An announcement disappears with its item, when its project is opened, when dismissed
 * or after a while; the badge stays until the item ends.
 */
import { create } from 'zustand'
import { commands, type ProjectAttention } from '../generated/bindings'
import { call, onDataChanged } from './core'
import { useProjectStore } from '../stores/projectStore'

interface AttentionState {
  items: ProjectAttention[]
  /** Keys of the items announced as a toast (and not dismissed). */
  announced: string[]
}

export const useProjectAttentionStore = create<AttentionState>(() => ({ items: [], announced: [] }))

/** The live items of one project (by project id). */
export function attentionFor(items: ProjectAttention[], projectId: string): ProjectAttention[] {
  return items.filter((i) => i.projectId === projectId)
}

/** The item's line, with `{project}` replaced by the project's name. */
export function attentionText(i: ProjectAttention): string {
  return i.title.split('{project}').join(i.projectName)
}

export const attentionKey = (i: ProjectAttention) => `${i.pluginId}|${i.id}|${i.projectRootKey}`

/** Re-check this often while items exist: an item also ends when its process exits (no event). */
const POLL_MS = 4000
/** An announcement hides itself after this long (the sidebar badge stays). */
export const ANNOUNCE_MS = 30_000

export function dismissAttention(key: string) {
  useProjectAttentionStore.setState((s) => ({ announced: s.announced.filter((k) => k !== key) }))
}

/** Switch to the item's project, then run its action (best effort). */
export async function goToAttention(i: ProjectAttention): Promise<void> {
  dismissAttention(attentionKey(i))
  const ps = useProjectStore.getState()
  const project = ps.projects.find((p) => p.id === i.projectId)
  if (project && ps.activeProject?.id !== project.id) {
    const { switchProject } = await import('./workspaceSave')
    await switchProject(project)
  }
  if (i.action) {
    const { executeCommand } = await import('../plugins/hostApi')
    await executeCommand(i.action.command, (i.action.args ?? undefined) as never).catch((e: unknown) => console.warn('[attention] action failed:', e))
  }
}

let started = false

/** Load and follow the items (once per app window). */
export function startProjectAttention(): () => void {
  if (started) return () => {}
  started = true
  const seen = new Set<string>()
  let first = true
  let timer = 0
  let busy = false
  let again = false

  const refresh = async () => {
    if (busy) {
      again = true
      return
    }
    busy = true
    try {
      const items = await call(commands.attentionList())
      const active = useProjectStore.getState().activeProject?.id
      const keys = new Set(items.map(attentionKey))
      const fresh: string[] = []
      for (const i of items) {
        const k = attentionKey(i)
        // Announce only items that appear while the app runs, for a project that is not open.
        if (!seen.has(k) && !first && i.projectId && i.projectId !== active) {
          fresh.push(k)
          window.setTimeout(() => dismissAttention(k), ANNOUNCE_MS)
        }
        seen.add(k)
      }
      for (const k of [...seen]) if (!keys.has(k)) seen.delete(k)
      first = false
      useProjectAttentionStore.setState((s) => ({ items, announced: [...s.announced, ...fresh].filter((k) => keys.has(k)) }))
      window.clearTimeout(timer)
      if (items.length > 0) timer = window.setTimeout(() => void refresh(), POLL_MS)
    } catch (e) {
      console.warn('[attention] list failed:', e)
    } finally {
      busy = false
      if (again) {
        again = false
        void refresh()
      }
    }
  }

  void refresh()
  const off = onDataChanged({ domain: 'attention' }, () => void refresh())
  // Opening a project ends its announcements.
  const offProject = useProjectStore.subscribe((s, prev) => {
    if (s.activeProject?.id === prev.activeProject?.id || !s.activeProject) return
    const id = s.activeProject.id
    const { items, announced } = useProjectAttentionStore.getState()
    const mine = new Set(items.filter((i) => i.projectId === id).map(attentionKey))
    if (announced.some((k) => mine.has(k))) useProjectAttentionStore.setState({ announced: announced.filter((k) => !mine.has(k)) })
  })
  return () => {
    off()
    offProject()
    window.clearTimeout(timer)
    started = false
  }
}
