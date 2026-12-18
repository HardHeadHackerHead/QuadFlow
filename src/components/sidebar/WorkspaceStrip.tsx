/**
 * The active project's workspaces, inside its sidebar card: a tab per workspace when there is more
 * than one, and a "+" that makes a new one (blank or from a template). Right-click a tab to rename,
 * pin it to the toolbar, reset or delete it.
 */
import { useEffect, useRef, useState } from 'react'
import { useWorkspaceActions } from '../../hooks/useWorkspaceActions'
import { TemplateLayoutPreview, useTemplateToolOptions, templateSummary } from '../workspace/WorkspaceLayoutPreview'
import { LAYOUT_PRESETS } from '../../lib/layoutUtils'
import type { Session } from '../../types'
import { TopLayer } from '../common/TopLayer'
import { useConfirmModalStore } from '../../stores/confirmModalStore'

export default function WorkspaceStrip({ accent }: { accent: string }) {
  const actions = useWorkspaceActions()
  const templateToolOptions = useTemplateToolOptions()
  const {
    projectWorkspaces, activeSession, templates,
    switchWorkspace, togglePin, renameWorkspace, deleteWorkspace, resetWorkspace,
    launchBlank, createFromTemplate, loadSessions, reloadTemplates,
    defaultSaved, saveCurrentAsDefault, handleResetTemplates,
    updateTemplate, deleteTemplate, addTemplate, cycleLayoutPreset, toggleTemplateTile,
  } = actions

  const [newMenu, setNewMenu] = useState(false)
  const [picker, setPicker] = useState(false)
  const [editing, setEditing] = useState(false)
  const [newName, setNewName] = useState('')
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; ws: Session } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const newBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    loadSessions()
    reloadTemplates()
  }, [loadSessions, reloadTemplates])

  useEffect(() => {
    if (!newMenu && !tabMenu) return
    const close = () => { setNewMenu(false); setTabMenu(null) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [newMenu, tabMenu])

  const commitRename = () => {
    if (renamingId && renameValue.trim()) renameWorkspace(renamingId, renameValue.trim())
    setRenamingId(null)
  }

  /** Delete a workspace (switching away first when it is the open one); its terminals stop. */
  const removeWorkspace = async (ws: Session) => {
    const ok = await useConfirmModalStore.getState().ask({
      title: 'Delete workspace',
      message: `Delete "${ws.name}"?
Its layout is removed and its terminals and agents are stopped.`,
      confirmLabel: 'Delete',
      kind: 'danger',
    })
    if (!ok) return
    if (ws.id === activeSession?.id) {
      const next = projectWorkspaces.find((w) => w.id !== ws.id)
      if (!next) return
      await switchWorkspace(next.id)
    }
    await deleteWorkspace(ws.id)
  }

  const multiple = projectWorkspaces.length > 1
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()

  return (
    <div onClick={stop} data-testid="workspace-strip">
      <div className="flex flex-wrap items-center gap-1">
        {multiple &&
          projectWorkspaces.map((ws) => {
            const active = ws.id === activeSession?.id
            return renamingId === ws.id ? (
              <input
                key={ws.id}
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename()
                  if (e.key === 'Escape') setRenamingId(null)
                }}
                onBlur={commitRename}
                className="w-24 rounded-md border border-vibe-border bg-vibe-bg px-1.5 py-0.5 text-[11px] text-vibe-text focus:outline-none"
              />
            ) : (
              <button
                key={ws.id}
                type="button"
                onClick={() => !active && switchWorkspace(ws.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setTabMenu({ x: e.clientX, y: e.clientY, ws })
                }}
                title={active ? `${ws.name} (open) — right-click for options` : `Switch to ${ws.name}`}
                className={`max-w-[9rem] truncate rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                  active ? 'font-medium text-vibe-text' : 'text-vibe-muted hover:bg-vibe-border/40 hover:text-vibe-text'
                }`}
                style={active ? { background: `color-mix(in srgb, ${accent} 22%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 45%, transparent)` } : undefined}
              >
                {ws.pinned && <span className="mr-1 opacity-70">•</span>}
                {ws.name}
              </button>
            )
          })}
        <button
          ref={newBtnRef}
          type="button"
          onClick={() => setNewMenu((v) => !v)}
          onMouseDown={stop}
          title="New workspace in this project"
          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-vibe-muted transition-colors hover:bg-vibe-border/40 hover:text-vibe-text ${multiple ? '' : 'opacity-80'}`}
        >
          <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          {multiple ? '' : 'Workspace'}
        </button>
      </div>

      {newMenu && (
        <TopLayer>
        <div
          data-qf-menu
          className="fixed z-[120] w-44 rounded-lg border border-vibe-border bg-vibe-surface py-1 shadow-xl"
          style={popoverPos(newBtnRef.current)}
          onMouseDown={stop}
        >
          <MenuItem onClick={() => { setNewMenu(false); launchBlank() }}>Blank workspace</MenuItem>
          <MenuItem onClick={() => { setNewMenu(false); setPicker(true) }}>From a template…</MenuItem>
        </div>
        </TopLayer>
      )}

      {tabMenu && (
        <TopLayer>
        <div
          data-qf-menu
          className="fixed z-[120] w-44 rounded-lg border border-vibe-border bg-vibe-surface py-1 shadow-xl"
          style={{ left: Math.min(tabMenu.x, window.innerWidth - 190), top: tabMenu.y }}
          onMouseDown={stop}
        >
          <MenuItem onClick={() => { setRenamingId(tabMenu.ws.id); setRenameValue(tabMenu.ws.name); setTabMenu(null) }}>Rename</MenuItem>
          <MenuItem onClick={() => { togglePin(tabMenu.ws.id); setTabMenu(null) }}>{tabMenu.ws.pinned ? 'Unpin from toolbar' : 'Pin to toolbar'}</MenuItem>
          {tabMenu.ws.id === activeSession?.id && (
            <MenuItem onClick={() => { resetWorkspace(); setTabMenu(null) }}>Reset layout</MenuItem>
          )}
          <MenuItem danger onClick={() => { const ws = tabMenu.ws; setTabMenu(null); void removeWorkspace(ws) }}>Delete…</MenuItem>
        </div>
        </TopLayer>
      )}

      {picker && (
        <div className="mt-2 rounded-lg border border-vibe-border bg-vibe-bg/60 p-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-vibe-muted">{editing ? 'Edit templates' : 'New from template'}</span>
            <div className="flex items-center gap-2">
              {!editing && (
                <button type="button" onClick={() => setEditing(true)} className="text-[10px] text-vibe-muted hover:text-vibe-text">Edit</button>
              )}
              <button type="button" onClick={() => { setPicker(false); setEditing(false) }} className="text-[10px] text-vibe-muted hover:text-vibe-text">Close</button>
            </div>
          </div>

          {editing ? (
            <div className="space-y-2">
              {templates.map((template) => (
                <div key={template.id} className="rounded-md border border-vibe-border bg-vibe-surface p-2">
                  <div className="mb-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => cycleLayoutPreset(template.id, template.layoutPreset)}
                      className="flex h-8 w-10 flex-shrink-0 items-center justify-center rounded border border-vibe-border bg-vibe-bg transition-colors hover:border-vibe-primary/50"
                      title={`Layout: ${LAYOUT_PRESETS.find((p) => p.type === template.layoutPreset)?.name || template.layoutPreset} (click to change)`}
                    >
                      <TemplateLayoutPreview template={template} />
                    </button>
                    <input
                      type="text"
                      value={template.name}
                      onChange={(e) => updateTemplate(template.id, { name: e.target.value })}
                      className="min-w-0 flex-1 rounded border border-vibe-border bg-vibe-bg px-1.5 py-0.5 text-xs text-vibe-text focus:border-vibe-primary focus:outline-none"
                    />
                    {templates.length > 1 && (
                      <button type="button" onClick={() => deleteTemplate(template.id)} className="flex-shrink-0 rounded p-0.5 text-vibe-muted hover:text-red-400" title="Delete template">
                        <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                  <div className="mb-1.5 flex items-center gap-3">
                    <Stepper label="Agents" value={template.agentCount} onChange={(n) => updateTemplate(template.id, { agentCount: n })} />
                    <Stepper label="Terms" value={template.terminalCount} onChange={(n) => updateTemplate(template.id, { terminalCount: n })} />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {templateToolOptions.map((opt) => (
                      <label key={opt.type} className="flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          checked={template.tiles.includes(opt.type)}
                          onChange={() => toggleTemplateTile(template.id, opt.type)}
                          className="h-3 w-3 rounded border-vibe-border text-vibe-primary focus:ring-0 focus:ring-offset-0"
                        />
                        <span className="text-[10px] text-vibe-muted">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={addTemplate}
                className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-vibe-border py-1.5 text-[10px] text-vibe-muted hover:border-vibe-primary/50"
              >
                + Add template
              </button>
              <div className="flex items-center gap-1.5 border-t border-vibe-border/50 pt-1">
                <button
                  type="button"
                  onClick={saveCurrentAsDefault}
                  className={`rounded px-2 py-1 text-[10px] font-medium ${defaultSaved ? 'bg-green-500/20 text-green-400' : 'border border-vibe-border text-vibe-muted hover:text-vibe-text'}`}
                  title="Use the current layout for new projects"
                >
                  {defaultSaved ? 'Saved' : 'Current layout as default'}
                </button>
                <button type="button" onClick={handleResetTemplates} className="px-2 py-1 text-[10px] text-vibe-muted hover:text-vibe-text">Reset</button>
                <div className="flex-1" />
                <button type="button" onClick={() => setEditing(false)} className="px-2 py-1 text-[10px] font-medium text-vibe-primary">Done</button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                {templates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={async () => {
                      await createFromTemplate(template, newName || undefined)
                      setNewName('')
                      setPicker(false)
                    }}
                    className="flex flex-col items-center gap-1 rounded-md border border-vibe-border bg-vibe-surface p-2 text-center transition-colors hover:border-vibe-primary/50"
                    title={template.description}
                  >
                    <div className="flex h-7 w-10 items-center justify-center rounded border border-vibe-border/50 bg-vibe-bg">
                      <TemplateLayoutPreview template={template} />
                    </div>
                    <div className="w-full truncate text-[11px] font-medium leading-tight text-vibe-text">{template.name}</div>
                    <div className="w-full truncate text-[9px] leading-tight text-vibe-muted">{templateSummary(template)}</div>
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Name (optional)"
                className="mt-2 w-full rounded border border-vibe-border bg-vibe-surface px-2 py-1 text-xs text-vibe-text focus:border-vibe-primary focus:outline-none"
              />
            </>
          )}
        </div>
      )}
    </div>
  )
}

function popoverPos(el: HTMLElement | null): React.CSSProperties {
  if (!el) return {}
  const r = el.getBoundingClientRect()
  return { left: Math.min(r.left, window.innerWidth - 186), top: r.bottom + 4 }
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick(): void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full px-3 py-1.5 text-left text-xs transition-colors ${danger ? 'text-red-400 hover:bg-red-500/10' : 'text-vibe-text hover:bg-vibe-border/50'}`}
    >
      {children}
    </button>
  )
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange(n: number): void }) {
  const btn = 'flex h-5 w-5 items-center justify-center rounded border border-vibe-border bg-vibe-bg text-xs text-vibe-muted hover:text-vibe-text'
  return (
    <div className="flex items-center gap-1">
      <span className="w-10 text-[10px] text-vibe-muted">{label}</span>
      <button type="button" className={btn} onClick={() => onChange(Math.max(0, value - 1))}>-</button>
      <span className="w-4 text-center text-xs text-vibe-text">{value}</span>
      <button type="button" className={btn} onClick={() => onChange(Math.min(6, value + 1))}>+</button>
    </div>
  )
}
