/**
 * An HTML report with its own styling: the page in a sandboxed iframe (see htmlDoc.ts) that
 * fills the report screen and scrolls itself. Hidden until the page's DOM is there, so a dark
 * report does not flash white. Links to elsewhere open in the browser (http, https, mailto) after
 * checking that the message came from this frame. Sandboxed plugins cannot nest frames: there the
 * screen says so and offers Show in folder.
 */
import { useEffect, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, Icon, Spinner } from '@quadflow/ui'
import { openUrl } from './Credit'
import { buildReportDoc, externalUrl, readFrameMessage, type ThemeMode } from './htmlDoc'
import { Empty } from './Section'

/** The frame document's URL, next to this module's `dist/` folder. */
function frameUrl(): string {
  return import.meta.url.replace(/\/dist\/[^?#]*(?:[?#].*)?$/, '/') + 'assets/report-frame.html'
}

function themeMode(ctx: PluginContext): ThemeMode {
  try {
    return ctx.ui.theme().mode === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/** Show the frame anyway when the page never says it is there (its DOM is broken, say). */
const SHOW_AFTER_MS = 2500

export function HtmlReport({ ctx, html, title, onShowInFolder }: { ctx: PluginContext; html: string; title: string; onShowInFolder(): void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [mode, setMode] = useState<ThemeMode>(() => themeMode(ctx))
  const [shown, setShown] = useState(false)
  const sandboxed = ctx.plugin?.isolation === 'sandboxed'

  useEffect(() => {
    const d = ctx.events.on('theme.changed', () => setMode(themeMode(ctx)))
    return () => d()
  }, [ctx])

  // Reload the frame (a new key) when the page or the mode changes.
  const key = `${mode}:${html.length}:${hash(html)}`

  useEffect(() => {
    if (sandboxed) return
    setShown(false)
    let sent = false
    const doc = buildReportDoc(html, mode)
    const timer = window.setTimeout(() => setShown(true), SHOW_AFTER_MS)
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow
      if (!win || e.source !== win) return
      const m = readFrameMessage(e.data)
      if (!m) return
      if (m.type === 'ready' && !sent) {
        sent = true
        win.postMessage({ __qfSnitch: 1, type: 'load', html: doc }, '*')
      } else if (m.type === 'shown') {
        window.clearTimeout(timer)
        setShown(true)
      } else if (m.type === 'link') {
        const url = externalUrl(m.href)
        if (url) openUrl(ctx, url)
        else ctx.log.info('report link not opened:', m.href.slice(0, 200))
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [ctx, html, mode, sandboxed, key])

  if (sandboxed) {
    return (
      <div className="qf-snitch__screen-pad">
        <Empty icon="file">
          HTML reports cannot be shown while Snitch runs sandboxed.{' '}
          <Button size="xs" variant="outline" leftIcon={<Icon name="folder" />} onClick={onShowInFolder}>
            Show in folder
          </Button>
        </Empty>
      </div>
    )
  }

  return (
    <div className="qf-snitch__html" data-testid="snitch-html-report" data-mode={mode}>
      {!shown && (
        <div className="qf-snitch__html-wait">
          <Spinner size="sm" />
        </div>
      )}
      <iframe
        key={key}
        ref={frame}
        className={`qf-snitch__html-frame${shown ? '' : ' qf-snitch__html-frame--hidden'}`}
        src={frameUrl()}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        data-testid="snitch-html-frame"
      />
    </div>
  )
}

/** A short, cheap fingerprint of the page (FNV-1a). */
function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}
