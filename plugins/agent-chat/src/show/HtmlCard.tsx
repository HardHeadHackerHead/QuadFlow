/**
 * A `quadflow show` call as an inline page: the copy the command made, in a sandboxed iframe
 * (opaque origin: `allow-scripts allow-forms`, never `allow-same-origin`), fitted to its content
 * height, themed like the chat, with a fullscreen overlay and "show file".
 *
 * The iframe loads `assets/render-frame.html` from the plugin (its own CSP; the app's CSP would
 * block the page's inline scripts in a `srcdoc` frame, which inherits it) and the page is posted
 * into it. Sandboxed plugins cannot nest frames (`frame-src 'none'`): there the card only names
 * the page and shows the file. The iframe is mounted only near the viewport; its last height is
 * remembered so a remount (virtualized list) does not jump.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { PluginContext } from '@quadflow/plugin-api'
import { useOverlay } from '@quadflow/ui'
import { Code } from '../rows/Code'
import type { ToolItem } from '../rows/group'
import { usePaths } from '../paths/context'
import { parseShowOutput, renderCandidates, type ShownPage } from './detect.ts'
import { buildPageHtml, cssColor, DEFAULT_TOKENS, readMessage, themeCss, type ThemeMode, type ThemeTokens } from './page.ts'

const MAX_HEIGHT = 1600
const INITIAL_HEIGHT = 180
/** Mount the iframe when the card comes this close to the viewport. */
const NEAR_MARGIN = '800px 0px'

/** Last measured heights by render id (renders never change, so neither does their height). */
const heights = new Map<string, number>()
/** Page text by render id (renders are immutable copies). */
const pages = new Map<string, Promise<{ html: string; scope: string; rel: string }>>()

/** The frame document's URL, next to this module's `dist/` folder. */
function frameUrl(): string {
  return import.meta.url.replace(/\/dist\/[^?#]*(?:[?#].*)?$/, '/') + 'assets/render-frame.html'
}

function loadPage(ctx: PluginContext, page: ShownPage, env: { projectRoot: string | null; home: string | null }) {
  let p = pages.get(page.id)
  if (!p) {
    p = (async () => {
      let last = 'Not found'
      for (const c of renderCandidates(page, env)) {
        try {
          const st = await ctx.fs.stat(c.rel, c.scope)
          if (!st || st.kind !== 'file') continue
          return { html: await ctx.fs.readText(c.rel, c.scope), scope: c.scope, rel: c.rel }
        } catch (e) {
          last = e instanceof Error ? e.message : String(e)
        }
      }
      throw new Error(last)
    })()
    p.catch(() => pages.delete(page.id))
    pages.set(page.id, p)
  }
  return p
}

/** The chat's resolved colors and fonts at `el`, and its light/dark mode. */
function readTheme(el: HTMLElement): { mode: ThemeMode; tokens: ThemeTokens } {
  const root = el.closest('[data-ac-mode]')
  const mode: ThemeMode = root?.getAttribute('data-ac-mode') === 'light' ? 'light' : 'dark'
  const cs = getComputedStyle(el)
  const d = DEFAULT_TOKENS[mode]
  const get = (name: string, fallback: string) => cssColor(cs.getPropertyValue(name)) || fallback
  return {
    mode,
    tokens: {
      bg: get('--qf-bg-elevated', d.bg),
      surface: get('--qf-surface', d.surface),
      text: get('--qf-text', d.text),
      muted: get('--qf-text-muted', d.muted),
      border: get('--qf-border', d.border),
      accent: get('--qf-primary', d.accent),
      font: cs.getPropertyValue('--ac-font').trim() || d.font,
      mono: cs.getPropertyValue('--ac-mono').trim() || d.mono,
    },
  }
}

export const HtmlCard = memo(function HtmlCard({ item }: { item: ToolItem; cwd: string }) {
  const state = !item.result ? 'running' : item.result.isError ? 'error' : 'done'
  const page = useMemo(() => (item.result && !item.result.isError ? parseShowOutput(item.result.text) : null), [item.result])
  if (state === 'running') {
    return (
      <div className="qf-ac__card qf-ac__htmlcard qf-ac__htmlcard--loading" data-kind="tool" data-tool="show">
        <div className="qf-ac__cardhead">
          <span className="qf-ac__cardtitle">Preparing page…</span>
        </div>
      </div>
    )
  }
  if (!page) {
    return (
      <div className="qf-ac__card qf-ac__htmlcard qf-ac__htmlcard--failed" data-kind="tool" data-tool="show">
        <div className="qf-ac__cardhead">
          <span className="qf-ac__cardtitle">Couldn’t show the page</span>
        </div>
        {item.result?.text.trim() && <Code code={item.result.text} label="output" maxLines={12} tone="error" />}
      </div>
    )
  }
  return <ShownCard page={page} />
})

/**
 * The frame protocol for one iframe: `ready` → `load` (the page with the theme read at `themeEl`),
 * `height` → `onHeight`, theme changes → `theme`. `onHeight(null)`: no height came (the page's
 * scripts did not run); show it anyway.
 */
function PageFrame(p: { html: string; title: string; themeEl: () => HTMLElement | null; onHeight?: (h: number | null) => void; visible?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const onHeight = useRef(p.onHeight)
  onHeight.current = p.onHeight
  const themeEl = useRef(p.themeEl)
  themeEl.current = p.themeEl
  const { html } = p
  useEffect(() => {
    let sent = false
    let lastTheme = ''
    let timer = 0
    const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ __qfRender: 1, ...m }, '*')
    const theme = () => {
      const el = themeEl.current()
      return el ? readTheme(el) : { mode: 'dark' as ThemeMode, tokens: DEFAULT_TOKENS.dark }
    }
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return
      const m = readMessage(e.data)
      if (!m) return
      if (m.type === 'ready' && !sent) {
        sent = true
        const t = theme()
        lastTheme = themeCss(t.mode, t.tokens)
        post({ type: 'load', html: buildPageHtml(html, t.mode, t.tokens, MAX_HEIGHT) })
        timer = window.setTimeout(() => onHeight.current?.(null), 2500)
      } else if (m.type === 'height') {
        window.clearTimeout(timer)
        onHeight.current?.(Math.max(24, Math.min(MAX_HEIGHT, Math.ceil(m.h))))
      }
      // `link`: pages cannot navigate; links from untrusted content are not opened.
    }
    // Follow theme changes (host light/dark, chat palette) without reloading the page.
    const update = () => {
      if (!sent) return
      const t = theme()
      const css = themeCss(t.mode, t.tokens)
      if (css === lastTheme) return
      lastTheme = css
      post({ type: 'theme', css, mode: t.mode })
    }
    const mo = new MutationObserver(update)
    const root = themeEl.current()?.closest('[data-ac-mode]')
    if (root) mo.observe(root, { attributes: true, attributeFilter: ['style', 'data-ac-mode'] })
    mo.observe(document.documentElement, { attributes: true })
    window.addEventListener('message', onMessage)
    return () => {
      window.clearTimeout(timer)
      mo.disconnect()
      window.removeEventListener('message', onMessage)
    }
  }, [html])
  return (
    <iframe
      ref={frame}
      className="qf-ac__htmlframe"
      src={frameUrl()}
      title={p.title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      style={p.visible === false ? { visibility: 'hidden' } : undefined}
    />
  )
}

function ShownCard({ page }: { page: ShownPage }) {
  const paths = usePaths()
  const ctx = paths?.ctx
  const sandboxed = ctx?.plugin?.isolation === 'sandboxed'
  const card = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [loaded, setLoaded] = useState<{ html: string; scope: string; rel: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [height, setHeight] = useState(() => heights.get(page.id) ?? INITIAL_HEIGHT)
  const [measured, setMeasured] = useState(() => heights.has(page.id))
  const [full, setFull] = useState(false)
  const projectRoot = paths?.env.projectRoot ?? null
  const home = paths?.env.home ?? null
  // Native child windows hide under the overlay (plugin-system.md §6.7).
  useOverlay(undefined, full)

  // Mount near the viewport only (and keep it once mounted).
  useEffect(() => {
    const el = card.current
    if (!el || near) return
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: NEAR_MARGIN })
    io.observe(el)
    return () => io.disconnect()
  }, [near])

  useEffect(() => {
    if (!near || !ctx) return
    let live = true
    loadPage(ctx, page, { projectRoot, home })
      .then((r) => live && setLoaded(r))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [near, ctx, page, projectRoot, home])

  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])

  const onHeight = useCallback(
    (h: number | null) => {
      if (h !== null) {
        heights.set(page.id, h)
        setHeight(h)
      }
      setMeasured(true)
    },
    [page.id],
  )
  const themeEl = useCallback(() => card.current, [])

  const reveal = () => {
    if (!ctx) return
    const where = loaded ?? renderCandidates(page, { projectRoot, home })[0]
    ctx.shell.revealInFileManager(where.rel, where.scope as 'projectPluginLocal' | 'home').catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not show the file', body: e instanceof Error ? e.message : String(e) }),
    )
  }

  const canFrame = !sandboxed && !error && !!ctx
  const head = (inOverlay: boolean) => (
    <div className="qf-ac__cardhead qf-ac__htmlhead">
      <span className="qf-ac__htmlicon" aria-hidden>
        ◧
      </span>
      <span className="qf-ac__cardtitle qf-ac__htmltitle" title={page.title}>
        {page.title}
      </span>
      {canFrame && loaded && (
        <button className="qf-ac__htmlbtn" onClick={() => setFull(!inOverlay)} title={inOverlay ? 'Close (Esc)' : 'Fullscreen'}>
          {inOverlay ? '✕' : '⤢'}
        </button>
      )}
      <button className="qf-ac__htmlbtn" onClick={reveal} title={page.file ?? 'Show the file'}>
        Show file
      </button>
    </div>
  )
  return (
    <div ref={card} className="qf-ac__card qf-ac__htmlcard" data-kind="tool" data-tool="show" data-render={page.id}>
      {head(false)}
      {sandboxed ? (
        <p className="qf-ac__htmlnote">Pages can’t be shown inline while Agent Chat runs sandboxed. Use Show file and open it in a browser.</p>
      ) : error ? (
        <p className="qf-ac__htmlnote qf-ac__htmlnote--error">
          Couldn’t render “{page.title}”: {error}. Use Show file to open it.
        </p>
      ) : (
        <div className="qf-ac__htmlbody" style={{ height }}>
          {near && loaded && <PageFrame html={loaded.html} title={page.title} themeEl={themeEl} onHeight={onHeight} visible={measured} />}
          {!measured && <div className="qf-ac__htmlloading">Loading page…</div>}
        </div>
      )}
      {full &&
        loaded &&
        // A window-wide overlay outside the chat's stacking context: a second instance of the page.
        createPortal(
          <div className="qf-ac__htmloverlay" onClick={(e) => e.target === e.currentTarget && setFull(false)} role="dialog" aria-label={page.title}>
            <div className="qf-ac__card qf-ac__htmlcard qf-ac__htmlcard--full" style={cardVars(card.current)}>
              {head(true)}
              <div className="qf-ac__htmlbody">
                <PageFrame html={loaded.html} title={page.title} themeEl={themeEl} />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

/** The chat's palette variables at `el`, for the overlay rendered outside the chat root. */
function cardVars(el: HTMLElement | null): CSSProperties | undefined {
  if (!el) return undefined
  const cs = getComputedStyle(el)
  const v: Record<string, string> = {}
  for (const k of ['--qf-bg-elevated', '--qf-surface', '--qf-border', '--qf-text', '--qf-text-muted', '--qf-primary', '--ac-font', '--ac-font-size']) {
    const x = cs.getPropertyValue(k).trim()
    if (x) v[k] = x
  }
  return { ...v, fontFamily: 'var(--ac-font, inherit)' } as CSSProperties
}

