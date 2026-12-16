/**
 * Project attention items (plugin API 1.11, `notifications.projectAttention`): something in a
 * project waits for the user, e.g. an agent waiting for an answer. Items are set by plugins (from
 * their UI or a CLI-mode sidecar) and live in the core (`domains::app::attention`); this module
 * keeps the live list for the sidebar badges and shows a toast for a new item in a project that is
 * not open, with **Go there** (switch to it, then run the item's action command).
 */
import { create } from 'zustand'
import { toast } from '@quadflow/ui'
import { commands, type ProjectAttention } from '../generated/bindings'
import { call, onDataChanged } from './core'
import { useProjectStore } from '../stores/projectStore'

interface AttentionState {
  items: ProjectAttention[]
}

export const useProjectAttentionStore = create<AttentionState>(() => ({ items: [] }))

/** The live items of one project (by project id). */
export function attentionFor(items: ProjectAttention[], projectId: string): ProjectAttention[] {
  return items.filter((i) => i.projectId === projectId)
}

/** The item's line, with `{project}` replaced by the project's name. */
export function attentionText(i: ProjectAttention): string {
  return i.title.split('{project}').join(i.projectName)
}

const keyOf = (i: ProjectAttention) => `${i.pluginId}|${i.id}|${i.projectRootKey}`

/** Re-check this often while items exist: an item also ends when its process exits (no event). */
const POLL_MS = 4000

/** Switch to the item's project, then run its action (best effort). */
export async function goToAttention(i: ProjectAttention): Promise<void> {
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

function announce(i: ProjectAttention) {
  void import('../plugins/hostApi/hostLayer').then(({ ensureToaster }) => {
    ensureToaster()
    toast({
      kind: 'info',
      title: attentionText(i),
      message: i.body ?? '',
      duration: 15000,
      action: i.projectId ? { label: 'Go there', onClick: () => void goToAttention(i) } : undefined,
    })
  })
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
      const keys = new Set(items.map(keyOf))
      for (const i of items) {
        const k = keyOf(i)
        // Announce only items that appear while the app runs, for a project that is not open.
        if (!seen.has(k) && !first && i.projectId !== active) announce(i)
        seen.add(k)
      }
      for (const k of [...seen]) if (!keys.has(k)) seen.delete(k)
      first = false
      useProjectAttentionStore.setState({ items })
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
  return () => {
    off()
    window.clearTimeout(timer)
    started = false
  }
}
