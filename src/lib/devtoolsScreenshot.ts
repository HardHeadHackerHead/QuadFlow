/**
 * App side of `quadflow screenshot` (main window only). The CLI writes a request into the app
 * DB (`devtools/screenshotRequest:<id>`, see `quadflow_core::domains::app::screenshot`); its
 * `DataChanged { settings }` lands here. We resolve the tile's on-screen rect and let the shell
 * capture QuadFlow's own window (`devtools_screenshot_answer`), which checks the
 * "Allow command-line screenshots" switch again and answers the CLI.
 */
import { commands, type DevtoolsRect } from '../generated/bindings'
import { onDataChanged } from './core'

const PREFIX = 'devtools/screenshotRequest:'
let installed = false

/** The tile's element: a terminal or tool tile, by id (with or without its `term:` / `tool:` prefix). */
function tileElement(tile: string): Element | null {
  const bare = tile.replace(/^(term|tool):/, '')
  for (const id of [tile, bare, `term:${bare}`, `tool:${bare}`]) {
    const esc = CSS.escape(id)
    const el =
      document.querySelector(`[data-terminal-id="${esc}"]:not([data-global])`) ??
      document.querySelector(`[data-tool-id="${esc}"]:not([data-global])`) ??
      document.querySelector(`[data-terminal-id="${esc}"]`) ??
      document.querySelector(`[data-tool-id="${esc}"]`)
    // Include the tile's title bar when it has one.
    if (el) return el.closest('.mosaic-window') ?? el
  }
  return null
}

async function answer(id: string): Promise<void> {
  const req = await commands.devtoolsScreenshotRequest(id)
  if (req.status !== 'ok' || !req.data) return // gone, stale, or screenshots are off
  let rect: DevtoolsRect | null = null
  let error: string | null = null
  if (req.data.tile) {
    const el = tileElement(req.data.tile)
    const r = el?.getBoundingClientRect()
    if (!r || r.width === 0 || r.height === 0) error = `no visible tile with id ${req.data.tile}`
    else rect = { x: r.left, y: r.top, width: r.width, height: r.height }
  }
  // Let the UI settle (a request often follows a change the agent just made). Not
  // requestAnimationFrame: it pauses while the window is covered or in the background.
  await new Promise((r) => setTimeout(r, 100))
  const res = await commands.devtoolsScreenshotAnswer(id, rect, error)
  if (res.status !== 'ok') console.warn('[devtools] screenshot failed:', res.error)
}

/** Answer `quadflow screenshot` requests (idempotent; main window only). */
export function installCliScreenshots(): void {
  if (installed) return
  installed = true
  onDataChanged({ domain: 'settings' }, (e) => {
    if (e.kind === 'deleted') return
    for (const changeId of e.ids) {
      if (changeId.startsWith(PREFIX)) void answer(changeId.slice(PREFIX.length)).catch((err) => console.warn('[devtools]', err))
    }
  })
}
