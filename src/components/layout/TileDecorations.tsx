/**
 * The badges plugins put in a tile's header (`ui.decorate`, API 1.13): a dot and/or a short
 * label each, in a fixed slot after the title. Clicking one runs the plugin's command when it
 * set one; right-clicking offers to hide that plugin's badges everywhere (toolbar setting
 * `hiddenDecorations`; shown again from the plugin's page in Settings → Plugins).
 */
import { useEffect, useState } from 'react'
import { useDecorations, type ShownDecoration } from '../../plugins/hostApi/decorations'
import { usePluginRegistry } from '../../plugins/registry'
import { useAppSettingsStore } from '../../stores/appSettingsStore'
import { runPluginCommand } from '../../plugins/commands'

const DOT: Record<string, string> = {
  success: 'bg-green-500',
  warning: 'bg-amber-400',
  error: 'bg-red-500',
  info: 'bg-sky-400',
  primary: 'bg-[var(--accent)]',
  muted: 'bg-zinc-500',
}

export default function TileDecorations({ tileId, compact = false }: { tileId: string; compact?: boolean }) {
  const shown = useDecorations((s) => s.byTile[tileId])
  const hidden = useAppSettingsStore((s) => s.toolbar.hiddenDecorations ?? [])
  const plugins = usePluginRegistry((s) => s.plugins)
  const [menu, setMenu] = useState<{ d: ShownDecoration; x: number; y: number } | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const list = Object.values(shown ?? {}).filter((d) => !hidden.includes(d.pluginId))
  if (list.length === 0) return null
  const pluginName = (id: string) => plugins.find((p) => p.id === id)?.name ?? id

  return (
    <div className="flex items-center gap-1 min-w-0 shrink" data-testid="tile-decorations">
      {list.map((d) => {
        const title = [d.tooltip, `From ${pluginName(d.pluginId)}`].filter(Boolean).join('\n')
        const body = (
          <>
            {d.dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT[d.dot] ?? DOT.muted}`} />}
            {d.label && !compact && <span className="truncate">{d.label}</span>}
          </>
        )
        const cls =
          'flex items-center gap-1 h-5 px-1.5 rounded text-[10px] leading-none text-zinc-300 bg-white/5 border border-white/10 max-w-[140px] min-w-0'
        const onContextMenu = (e: React.MouseEvent) => {
          e.preventDefault()
          e.stopPropagation()
          setMenu({ d, x: e.clientX, y: e.clientY })
        }
        return d.command ? (
          <button
            key={`${d.pluginId}:${d.key}`}
            className={`${cls} hover:bg-white/10 cursor-pointer`}
            title={title}
            data-plugin={d.pluginId}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              void runPluginCommand(d.pluginId, d.command!, { tileId }).catch((err) => console.warn('[decorations]', err))
            }}
            onContextMenu={onContextMenu}
          >
            {body}
          </button>
        ) : (
          <span key={`${d.pluginId}:${d.key}`} className={cls} title={title} data-plugin={d.pluginId} onContextMenu={onContextMenu}>
            {body}
          </span>
        )
      })}
      {menu && (
        <div
          className="fixed z-[1000] min-w-[180px] py-1 rounded-md border border-white/10 bg-zinc-900 shadow-xl text-xs text-zinc-200"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="w-full text-left px-3 py-1.5 hover:bg-white/10"
            onClick={() => {
              useAppSettingsStore.getState().setDecorationsHidden(menu.d.pluginId, true)
              setMenu(null)
            }}
          >
            Hide badges from {pluginName(menu.d.pluginId)}
          </button>
        </div>
      )}
    </div>
  )
}
