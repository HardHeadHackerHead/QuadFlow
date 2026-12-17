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
 *
 * Pages can collect input (`qf.save` / `qf.submit` / `qf.skip`, or a plain form): the answer is
 * saved next to the render (answers.ts) and the agent reads it with `quadflow show answer <id>`.
 * The card shows whether an agent waits for it and Skip; its bar sticks to the bottom of the chat
 * while the page is taller than the view and offers Submit while the page's own button is out of
 * view. After a submit it confirms what happened: sent to the waiting agent, read by the agent,
 * or (nobody waits) "Tell the agent" (a note in the composer — never sent by itself) — with
 * Change answer. Whether an agent waits comes from the waiting marker and this chat's transcript
 * (reads.ts: a stopped wait whose command lived on does not count).
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PluginContext } from '@quadflow/plugin-api'
import { useOverlay } from '@quadflow/ui'
import { Code } from '../rows/Code'
import type { ToolItem } from '../rows/group'
import { usePaths } from '../paths/context'
import { parseShowOutput, renderCandidates, type ShownPage } from './detect.ts'
import { buildPageHtml, cssColor, DEFAULT_TOKENS, readMessage, THEME_FILE, themeCss, type PageInit, type PipRect, type SavedTheme, type ThemeMode, type ThemeTokens } from './page.ts'
import { feedbackOf, loadFeedback, saveFeedback, subscribeFeedback, type FeedbackTarget } from './feedbackStore.ts'
import type { FeedbackRating } from './feedback.ts'
import { answerState, tellAgentText } from './answer.ts'
import { afterAnswer, agentWaits, type AfterAnswer } from './reads.ts'
import { PAGE_ASSETS } from './kit/index.ts'
import * as answers from './answers.ts'
import { useShowContext } from './context.ts'
import { composerBus } from '../composer/bus'
import { attachLive, liveKnown, liveSnapshot, subscribeLive, type LiveSnapshot } from './liveStore.ts'
import { liveAgo } from './live.ts'
import { setPin, usePins } from './pinStore.ts'
import { isPinned } from './pins.ts'
import { popOutPage } from './popout.ts'

const MAX_HEIGHT = 1600
const INITIAL_HEIGHT = 180
/** Mount the iframe when the card comes this close to the viewport. */
const NEAR_MARGIN = '800px 0px'

/** Last measured heights by render id (a new revision keeps the old height until it measures). */
const heights = new Map<string, number>()
/** Page text by `<render id>@<revision>` (a revision never changes; `show update` makes a new one). */
const pages = new Map<string, Promise<{ html: string; scope: string; rel: string }>>()

/** The frame document's URL, next to this module's `dist/` folder. */
function frameUrl(): string {
  return import.meta.url.replace(/\/dist\/[^?#]*(?:[?#].*)?$/, '/') + 'assets/render-frame.html'
}

export function loadPage(ctx: PluginContext, page: ShownPage, env: { projectRoot: string | null; home: string | null }, rev = 0) {
  const key = `${page.id}@${rev}`
  let p = pages.get(key)
  if (!p) {
    p = (async () => {
      let last = 'Not found'
      for (const c of renderCandidates(page, env)) {
        try {
          // The project's own scope, explicitly (a popped-out page may belong to another project).
          const o = c.scope === 'projectPluginLocal' && env.projectRoot && answers.supportsProjectRoot(ctx) ? { projectRoot: env.projectRoot } : undefined
          const st = await ctx.fs.stat(c.rel, c.scope, o)
          if (!st || st.kind !== 'file') continue
          return { html: await ctx.fs.readText(c.rel, c.scope, o), scope: c.scope, rel: c.rel }
        } catch (e) {
          last = e instanceof Error ? e.message : String(e)
        }
      }
      throw new Error(last)
    })()
    p.catch(() => pages.delete(key))
    // Revision 0 (not known yet) is never cached: the next read must see the file as it is then.
    if (rev > 0) pages.set(key, p)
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

/**
 * The chat's theme for `quadflow show snapshot` (pluginData theme.json): written when a card reads
 * a theme that differs from the saved one, so a snapshot looks like the chat.
 */
let savedTheme: SavedTheme | null = null
let themeWrite = 0
function rememberTheme(ctx: PluginContext | undefined, mode: ThemeMode, tokens: ThemeTokens) {
  if (!ctx) return
  const prev = savedTheme
  if (prev && prev.mode === mode && JSON.stringify(prev.tokens[mode]) === JSON.stringify(tokens)) return
  savedTheme = { mode, tokens: { ...(prev?.tokens ?? {}), [mode]: tokens }, updatedAt: new Date().toISOString() }
  window.clearTimeout(themeWrite)
  themeWrite = window.setTimeout(() => {
    if (savedTheme) void ctx.fs.writeText(THEME_FILE, JSON.stringify(savedTheme, null, 2), 'pluginData').catch(() => undefined)
  }, 1000)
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
 * The frame protocol for one iframe: `ready` → `load` (the page with the theme read at `themeEl`
 * and its saved answer), `height` → `onHeight`, theme changes → `theme`, the answer messages
 * (answers.ts). `onHeight(null)`: no height came (the page's scripts did not run); show it anyway.
 * `main`: the card's own frame (its scroll position is the one restored).
 */
/** The page's submit button as it reports it (frame viewport coordinates). */
export interface SubmitState {
  can: boolean
  top: number | null
  bottom: number | null
  label: string
}

function PageFrame(p: {
  id: string
  /** The page revision this frame shows (a new revision is a new frame). */
  rev?: number
  html: string
  title: string
  main: boolean
  themeEl: () => HTMLElement | null
  onHeight?: (h: number | null) => void
  visible?: boolean
  /** The main frame: its submit button, reveal requests and a way to post to it. */
  onSubmitState?: (s: SubmitState) => void
  onReveal?: (top: number, bottom: number) => void
  postRef?: { current: ((m: Record<string, unknown>) => void) | null }
  onTheme?: (mode: ThemeMode, tokens: ThemeTokens) => void
  /** The page's focus region for a pinned thumbnail (`data-qf-pip`), null for none. */
  onRegion?: (r: PipRect | null) => void
  /** Esc in the page (it did not handle it). */
  onEscape?: () => void
  className?: string
  /** Not reachable by keyboard (a pinned thumbnail). */
  inert?: boolean
  /** Never scrolls inside (its box is as tall as the page: a pinned card scrolls around it). */
  noScroll?: boolean
}) {
  const extra = useRef({ onSubmitState: p.onSubmitState, onReveal: p.onReveal, onTheme: p.onTheme, onRegion: p.onRegion, onEscape: p.onEscape })
  extra.current = { onSubmitState: p.onSubmitState, onReveal: p.onReveal, onTheme: p.onTheme, onRegion: p.onRegion, onEscape: p.onEscape }
  const postRef = p.postRef
  const frame = useRef<HTMLIFrameElement>(null)
  const onHeight = useRef(p.onHeight)
  onHeight.current = p.onHeight
  const themeEl = useRef(p.themeEl)
  themeEl.current = p.themeEl
  const { html, id, main } = p
  // Layout effect: listen before the frame can load (it may come from the cache at once).
  useLayoutEffect(() => {
    let sent = false
    let lastTheme = ''
    let timer = 0
    const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ __qfRender: 1, ...m }, '*')
    const theme = () => {
      const el = themeEl.current()
      const t = el ? readTheme(el) : { mode: 'dark' as ThemeMode, tokens: DEFAULT_TOKENS.dark }
      if (el) extra.current.onTheme?.(t.mode, t.tokens)
      return t
    }
    const offFrame = answers.addFrame(id, post)
    const onMessage = (e: MessageEvent) => {
      // Only this frame's page: the sandboxed iframe's window (an opaque origin, so no origin check).
      if (!frame.current || e.source !== frame.current.contentWindow) return
      const m = readMessage(e.data)
      if (!m) return
      if (m.type === 'ready' && !sent) {
        sent = true
        const t = theme()
        lastTheme = themeCss(t.mode, t.tokens)
        const snap = answers.snapshot(id)
        const init: PageInit = {
          answer: answers.pageAnswer(snap?.file ?? null),
          editing: !!snap && (snap.editing || answerState(snap.file) === 'editing'),
          scrollY: main ? answers.getScroll(id) : 0,
          readOnly: snap?.readOnly ?? null,
          data: liveSnapshot(id).data,
          steps: answers.getSteps(id),
        }
        post({ type: 'load', html: buildPageHtml(html, t.mode, t.tokens, MAX_HEIGHT, init, PAGE_ASSETS) })
        timer = window.setTimeout(() => onHeight.current?.(null), 2500)
      } else if (m.type === 'height') {
        window.clearTimeout(timer)
        onHeight.current?.(Math.max(24, Math.min(MAX_HEIGHT, Math.ceil(m.h))))
      } else if (m.type === 'uses-answers') {
        answers.markUsesAnswers(id)
      } else if (m.type === 'answer-save') {
        void answers.save(id, m.status, m.data, post).then((ack) => post({ type: 'answer-ack', req: m.req, ...ack }))
      } else if (m.type === 'scroll') {
        if (main) answers.setScroll(id, m.y)
      } else if (m.type === 'steps') {
        answers.setSteps(id, m.steps)
      } else if (m.type === 'submit-state') {
        extra.current.onSubmitState?.(m)
      } else if (m.type === 'reveal') {
        extra.current.onReveal?.(m.top, m.bottom)
      } else if (m.type === 'pip') {
        extra.current.onRegion?.(m.r)
      } else if (m.type === 'escape') {
        extra.current.onEscape?.()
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
    if (postRef) postRef.current = post
    return () => {
      if (postRef && postRef.current === post) postRef.current = null
      window.clearTimeout(timer)
      mo.disconnect()
      offFrame()
      window.removeEventListener('message', onMessage)
    }
  }, [html, id, main, postRef])
  return (
    <iframe
      ref={frame}
      className={`qf-ac__htmlframe${p.className ? ` ${p.className}` : ''}`}
      data-rev={p.rev ?? 1}
      src={frameUrl()}
      title={p.title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      tabIndex={p.inert ? -1 : undefined}
      scrolling={p.noScroll ? 'no' : undefined}
      style={p.visible === false ? { visibility: 'hidden' } : undefined}
    />
  )
}

/** The render's answer state (answers.ts), re-rendered on change. */
function useAnswer(id: string, attached: boolean): answers.AnswerSnapshot | null {
  const sub = useCallback((l: () => void) => (attached ? answers.subscribe(id, l) : () => {}), [id, attached])
  const get = useCallback(() => (attached ? answers.snapshot(id) : null), [id, attached])
  return useSyncExternalStore(sub, get)
}

/** A page's live revision and data (liveStore.ts), re-rendered on change. */
function useLive(id: string, attached: boolean): LiveSnapshot {
  const sub = useCallback((l: () => void) => (attached ? subscribeLive(id, l) : () => {}), [id, attached])
  const get = useCallback(() => liveSnapshot(id), [id])
  return useSyncExternalStore(sub, get)
}

/** "Live · updated 3s ago", ticking. */
function LiveBadge({ at, kind }: { at: string; kind: 'page' | 'data' }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const age = Date.now() - Date.parse(at)
    const t = window.setInterval(() => setNow(Date.now()), age < 60_000 ? 1000 : 15_000)
    return () => window.clearInterval(t)
  }, [at, now < Date.parse(at) + 60_000])
  const fresh = now - Date.parse(at) < 8000
  const ago = liveAgo(at, now)
  return (
    <span className={`qf-ac__live${fresh ? ' qf-ac__live--fresh' : ''}`} data-testid="show-live" title={`${kind === 'data' ? 'New data' : 'Updated by the agent'} ${ago}`}>
      <span className="qf-ac__livedot" aria-hidden />
      Live<span className="qf-ac__liveago"> · {kind === 'data' ? 'data' : 'updated'} {ago}</span>
    </span>
  )
}

/** The parts of a card's head, for a view that lays out its own (the picture-in-picture panel). */
export interface CardHead {
  liveBadge: ReactNode
  badge: ReactNode
  feedback: ReactNode
  pinned: boolean
  togglePin: () => void
  popOut: (() => void) | null
  openFull: (() => void) | null
  revealFile: () => void
  waiting: boolean
  state: ReturnType<typeof answerState>
}

/** What a picture-in-picture card reports: the page's natural height and its focus region. */
export interface PipReport {
  height: number | null
  region: PipRect | null
}

/** How a picture-in-picture card shows its page (set by PipDock). */
export interface PipView {
  /** The thumbnail: scaled, not interactive. */
  mini: boolean
  style?: CSSProperties
  innerStyle?: CSSProperties
}

export interface ShownCardProps {
  page: ShownPage
  /**
   * `card`: inline in the chat (fitted to the page's height); `tile`: fills a popped-out tile;
   * `pip`: a pinned page floating over the chat (src/show/pip/), laid out by `pipView`.
   */
  variant?: 'card' | 'tile' | 'pip'
  /** `pip`: the head, from the card's parts. */
  renderHead?: (h: CardHead) => ReactNode
  pipView?: PipView
  onPip?: (r: PipReport) => void
  /** `pip`: Esc pressed in the page (the expanded panel shrinks). */
  onEscape?: () => void
}

export function ShownCard({ page, variant = 'card', renderHead, pipView, onPip, onEscape }: ShownCardProps) {
  const tile = variant === 'tile'
  const pip = variant === 'pip'
  const inline = variant === 'card'
  const paths = usePaths()
  const ctx = paths?.ctx
  const { terminalId, reads, agent } = useShowContext()
  const agentReads = reads.get(page.id) ?? null
  const sandboxed = ctx?.plugin?.isolation === 'sandboxed'
  const card = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(!inline)
  const [loaded, setLoaded] = useState<{ html: string; scope: string; rel: string; rev: number } | null>(null)
  /** The revision shown before an update, kept on screen until the new one has measured. */
  const [stale, setStale] = useState<{ html: string; rev: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [height, setHeight] = useState(() => heights.get(page.id) ?? INITIAL_HEIGHT)
  const [measured, setMeasured] = useState(() => heights.has(page.id))
  const [full, setFull] = useState(false)
  const [attached, setAttached] = useState(false)
  const [flash, setFlash] = useState(false)
  const projectRoot = paths?.env.projectRoot ?? null
  const home = paths?.env.home ?? null
  const answer = useAnswer(page.id, attached)
  const live = useLive(page.id, attached)
  const pins = usePins(ctx, projectRoot)
  const pinned = isPinned(pins, page.id)
  const [submit, setSubmit] = useState<SubmitState | null>(null)
  const [submitHidden, setSubmitHidden] = useState(false)
  const [stuck, setStuck] = useState(false)
  const postRef = useRef<((m: Record<string, unknown>) => void) | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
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
    // 0 = the latest, revision not known yet (fixed once the live entry has read it).
    const rev = liveKnown(page.id) ? liveSnapshot(page.id).revision : 0
    loadPage(ctx, page, { projectRoot, home }, rev)
      .then((r) => live && setLoaded({ ...r, rev }))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [near, ctx, page, projectRoot, home])

  // The answer store: read the saved answer / waiting marker, flush drafts when unmounting. Then
  // live updates: the page's revision and pushed data.
  const located = !!loaded
  useEffect(() => {
    if (!ctx || !loaded) return
    let live = true
    const { detach, ready } = answers.attach(ctx, page.id, page.file, { scope: loaded.scope, rel: loaded.rel }, { projectRoot })
    const loc = answers.locationOf(page.id)
    const lv = loc ? attachLive(ctx, page.id, loc) : null
    void Promise.all([ready, lv?.ready]).then(() => {
      if (!live) return
      setLoaded((l) => (l && l.rev === 0 ? { ...l, rev: liveSnapshot(page.id).revision } : l))
      setAttached(true)
    })
    return () => {
      live = false
      lv?.detach()
      detach()
    }
    // Attach once per page (a new revision keeps the same answers and live entries).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, located, page.id, page.file, projectRoot])

  // `quadflow show update`: load the new revision; the old frame stays until the new one measured.
  const loadedRev = loaded?.rev ?? 0
  useEffect(() => {
    if (!ctx || !loaded || !attached || loadedRev === 0 || live.revision <= loadedRev) return
    let on = true
    const rev = live.revision
    void (async () => {
      await answers.flush(page.id) // a draft typed a moment ago goes into the new revision
      const r = await loadPage(ctx, page, { projectRoot, home }, rev)
      if (!on) return
      setStale({ html: loaded.html, rev: loaded.rev })
      setLoaded({ ...r, rev })
    })().catch(() => undefined)
    return () => {
      on = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.revision, loadedRev, attached])

  // "Go there" from the shell's waiting toast: scroll this card into view.
  useEffect(() => {
    if (!inline) return
    const reveal = (id: string) => {
      if (id !== page.id || !answers.takeFocus(id)) return
      card.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setFlash(true)
      window.setTimeout(() => setFlash(false), 1600)
    }
    reveal(page.id)
    return answers.onFocusRequest(reveal)
  }, [page.id, inline])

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
      setStale(null)
    },
    [page.id],
  )
  const themeEl = useCallback(() => card.current, [])
  const onTheme = useCallback((mode: ThemeMode, tokens: ThemeTokens) => rememberTheme(ctx, mode, tokens), [ctx])
  // A pinned thumbnail: the page's natural height and the part it shows (`data-qf-pip`).
  const [region, setRegion] = useState<PipRect | null>(null)
  const onPipRef = useRef(onPip)
  onPipRef.current = onPip
  useEffect(() => {
    if (pip) onPipRef.current?.({ height: measured ? height : null, region })
  }, [pip, measured, height, region])

  // Feedback (👍 / 👎 and a note): kept by QuadFlow for reviewing pages, never sent to the agent.
  const fbTarget = useMemo<FeedbackTarget | null>(
    () =>
      loaded
        ? { id: page.id, title: page.title, file: page.file, loaded: { scope: loaded.scope, rel: loaded.rel }, projectRoot, agent: { providerId: agent?.providerId ?? null, sessionId: agent?.sessionId ?? null } }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [located, page.id, page.title, page.file, projectRoot, agent?.providerId, agent?.sessionId],
  )
  const fbSub = useCallback((l: () => void) => subscribeFeedback(page.id, l), [page.id])
  const fb = useSyncExternalStore(fbSub, () => feedbackOf(page.id))
  const [noteOpen, setNoteOpen] = useState(false)
  useEffect(() => {
    if (ctx && fbTarget) void loadFeedback(ctx, fbTarget)
  }, [ctx, fbTarget])

  // Is the page's own submit button in view (else the bar offers Submit)? Is the bar stuck to the
  // bottom of the chat (the chat's "Jump to latest" button moves up)?
  const stickyBar = inline && !!answer && (answer.usesAnswers || !!answer.waiting) && (answer.editing || (answerState(answer.file) !== 'submitted' && answerState(answer.file) !== 'declined'))
  useEffect(() => {
    if (!inline || (!submit?.can && !stickyBar)) {
      setSubmitHidden(false)
      setStuck(false)
      return
    }
    const el = card.current
    const scroller = scrollParent(el)
    const check = () => {
      const frame = el?.querySelector<HTMLIFrameElement>('.qf-ac__htmlbody iframe')
      if (!frame || !el) return
      const fr = frame.getBoundingClientRect()
      const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
      const bar = barRef.current?.getBoundingClientRect()
      setStuck(!!bar && stickyBar && el.getBoundingClientRect().bottom > view.bottom + 2 && bar.top < view.bottom)
      if (!submit?.can) return setSubmitHidden(false)
      const bottom = Math.min(view.bottom, bar && bar.top > view.top ? bar.top : view.bottom)
      if (submit.top === null || submit.bottom === null) return setSubmitHidden(true)
      const inFrame = submit.top >= 0 && submit.bottom <= fr.height + 1
      const top = fr.top + submit.top
      const bot = fr.top + submit.bottom
      setSubmitHidden(!(inFrame && top >= view.top - 1 && bot <= bottom + 1))
    }
    check()
    const target: EventTarget = scroller ?? window
    target.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null
    if (ro && el) ro.observe(el)
    return () => {
      target.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
      ro?.disconnect()
    }
  }, [submit, stickyBar, inline])

  // An error in the page: scroll the chat to it.
  const onReveal = useCallback((top: number, bottom: number) => {
    const el = card.current
    const frame = el?.querySelector<HTMLIFrameElement>('.qf-ac__htmlbody iframe')
    const scroller = scrollParent(el)
    if (!frame || !scroller) return
    const fr = frame.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    const y = fr.top + top
    if (y >= view.top + 8 && fr.top + bottom <= view.bottom - 64) return
    scroller.scrollBy({ top: y - (view.top + view.height / 3), behavior: 'smooth' })
  }, [])

  const reveal = () => {
    if (!ctx) return
    const where = loaded ?? renderCandidates(page, { projectRoot, home })[0]
    ctx.shell.revealInFileManager(where.rel, where.scope as 'pluginData' | 'projectPluginLocal' | 'home').catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not show the file', body: e instanceof Error ? e.message : String(e) }),
    )
  }
  const togglePin = () => {
    if (!ctx) return
    setPin(ctx, projectRoot, page.id, page.title, !pinned).catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not save the pin', body: e instanceof Error ? e.message : String(e) }),
    )
  }
  const popOut = () => {
    if (!ctx) return
    void answers.flush(page.id)
    popOutPage(ctx, { id: page.id, title: page.title, file: page.file, projectRoot }).catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not pop out the page', body: e instanceof Error ? e.message : String(e) }),
    )
  }

  const canFrame = !sandboxed && !error && !!ctx
  const state = answerState(answer?.file ?? null)
  const rate = (r: FeedbackRating) => {
    if (!ctx || !fbTarget) return
    const next = fb?.rating === r ? null : r
    setNoteOpen(next !== null)
    saveFeedback(ctx, fbTarget, next, { answer: state }).catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not save your feedback', body: e instanceof Error ? e.message : String(e) }),
    )
  }
  const saveNote = (note: string) => {
    setNoteOpen(false)
    if (!ctx || !fbTarget || !fb) return
    saveFeedback(ctx, fbTarget, fb.rating, { note, answer: state }).catch((e: unknown) =>
      ctx.notifications.toast({ kind: 'error', title: 'Could not save your note', body: e instanceof Error ? e.message : String(e) }),
    )
  }
  const feedbackButtons = canFrameFeedback(ctx, fbTarget) && (
    <span className={`qf-ac__fb${fb ? ' qf-ac__fb--rated' : ''}`} data-testid="show-feedback" data-rating={fb?.rating}>
      <button
        className={`qf-ac__fbbtn${fb?.rating === 'up' ? ' qf-ac__fbbtn--on' : ''}`}
        onClick={() => rate('up')}
        title={fb?.rating === 'up' ? 'You liked this page (click to remove)' : 'Good page (kept by QuadFlow for improving pages; the agent is not told)'}
        aria-label="Good page"
        aria-pressed={fb?.rating === 'up'}
        data-testid="show-feedback-up"
      >
        <Thumb />
      </button>
      <button
        className={`qf-ac__fbbtn${fb?.rating === 'down' ? ' qf-ac__fbbtn--on' : ''}`}
        onClick={() => rate('down')}
        title={fb?.rating === 'down' ? 'You disliked this page (click to remove)' : 'Bad page (kept by QuadFlow for improving pages; the agent is not told)'}
        aria-label="Bad page"
        aria-pressed={fb?.rating === 'down'}
        data-testid="show-feedback-down"
      >
        <Thumb down />
      </button>
      {fb && !noteOpen && (
        <button className="qf-ac__fbbtn qf-ac__fbbtn--note" onClick={() => setNoteOpen(true)} title={fb.note ? `Your note: ${fb.note}` : 'Add a note'} aria-label={fb.note ? 'Edit your note' : 'Add a note'} data-testid="show-feedback-note-open">
          {fb.note ? '✎ Note' : '+ Note'}
        </button>
      )}
    </span>
  )
  // An agent waits: the marker is live, and when this chat ran waits for the page one still runs.
  const agentWaiting = agentWaits(!!answer?.waiting, agentReads)
  const waiting = agentWaiting && (state === 'none' || state === 'draft' || state === 'editing')
  const badge =
    waiting ? (
      <span className="qf-ac__ansbadge qf-ac__ansbadge--waiting" data-testid="show-waiting">
        Waiting for your answer
      </span>
    ) : state === 'submitted' ? (
      <span className="qf-ac__ansbadge qf-ac__ansbadge--done" data-testid="show-answered">
        ✓ Answered
      </span>
    ) : state === 'declined' ? (
      <span className="qf-ac__ansbadge" data-testid="show-skipped">
        Skipped
      </span>
    ) : state === 'editing' || answer?.editing ? (
      <span className="qf-ac__ansbadge" data-testid="show-editing">
        Editing answer
      </span>
    ) : null
  // Live: replaced by the agent (`show update`) or fed data (`show data`): the latest of the two.
  const liveAt = [live.revision > 1 ? live.updatedAt : '', live.dataRevision > 0 ? live.dataAt : ''].filter(Boolean).sort().pop() ?? ''
  const liveBadge = liveAt ? <LiveBadge at={liveAt} kind={liveAt === live.dataAt && live.dataRevision > 0 ? 'data' : 'page'} /> : null
  const head = (inOverlay: boolean) => (
    <div className="qf-ac__cardhead qf-ac__htmlhead">
      <span className="qf-ac__htmlicon" aria-hidden>
        ◧
      </span>
      <span className="qf-ac__cardtitle qf-ac__htmltitle" title={page.title}>
        {page.title}
      </span>
      {liveBadge}
      {badge}
      {!inOverlay && feedbackButtons}
      {ctx && (
        <button
          className={`qf-ac__htmlbtn qf-ac__htmlbtn--icon qf-ac__pinbtn${pinned ? ' qf-ac__pinbtn--on' : ''}`}
          onClick={togglePin}
          title={pinned ? 'Unpin (pinned pages float over the chat and come first in the gallery)' : 'Pin: keep it floating over the chat while you read on, and first in the gallery'}
          aria-label={pinned ? 'Unpin the page' : 'Pin the page'}
          aria-pressed={pinned}
          data-testid="show-pin"
        >
          <PinIcon on={pinned} />
        </button>
      )}
      {canFrame && loaded && !tile && !inOverlay && (
        <button className="qf-ac__htmlbtn qf-ac__htmlbtn--icon" onClick={popOut} title="Pop out: open the page in its own tile (stays live; answers work there too)" aria-label="Pop out" data-testid="show-popout">
          <PopIcon />
        </button>
      )}
      {canFrame && loaded && !tile && (
        <button className="qf-ac__htmlbtn qf-ac__htmlbtn--icon" onClick={() => setFull(!inOverlay)} title={inOverlay ? 'Close (Esc)' : 'Fullscreen'} aria-label={inOverlay ? 'Close' : 'Fullscreen'}>
          {inOverlay ? '✕' : '⤢'}
        </button>
      )}
      <button className="qf-ac__htmlbtn" onClick={reveal} title={page.file ?? 'Show the file'}>
        Show file
      </button>
    </div>
  )
  // Change answer: the submitted answer stays final on disk until the first change.
  const final = (state === 'submitted' || state === 'declined') && !answer?.editing
  const canSkip = !!answer && !answer.readOnly && !final && (waiting || answer.usesAnswers)
  const after: AfterAnswer | null =
    final && answer?.file
      ? afterAnswer({
          status: state as 'submitted' | 'declined',
          revision: answer.file.revision,
          answeredAt: answer.file.updatedAt,
          // Waiting now, or when the answer was submitted (the agent's wait ends as it reads it).
          waiting: agentWaiting || !!agentReads?.waiting || agentWaits(answer.waitedAtSubmit, agentReads),
          reads: agentReads,
          canTell: !!terminalId,
          dismissed: answer.tellDismissed,
        })
      : null
  const tell = () => {
    if (!terminalId) return
    if (composerBus.insert(terminalId, tellAgentText(page.title, page.id))) answers.dismissTell(page.id)
    else ctx?.notifications.toast({ kind: 'warning', title: 'No message box to write into', body: 'Open the chat of the terminal running the agent, then tell it you answered the page.' })
  }
  const offerSubmit = !!answer && !final && !answer.readOnly && !!submit?.can && submitHidden
  const liveAnswer = !!answer && (answer.usesAnswers || waiting) && !final
  const bar = (inOverlay: boolean) =>
    answer &&
    (answer.usesAnswers || waiting || final || answer.error) && (
      <div
        ref={inOverlay ? undefined : barRef}
        className={`qf-ac__ansbar${liveAnswer && !inOverlay && inline ? ' qf-ac__ansbar--sticky' : ''}${final ? ' qf-ac__ansbar--done' : ''}`}
        data-testid="show-answerbar"
        data-after={after ?? undefined}
      >
        {answer.error ? (
          <span className="qf-ac__ansnote qf-ac__ansnote--error">{answer.error}</span>
        ) : answer.readOnly ? (
          <span className="qf-ac__ansnote">{answer.readOnly}</span>
        ) : final && after ? (
          <Confirmation state={state} after={after} revision={answer.file?.revision ?? 1} />
        ) : state === 'editing' || answer.editing ? (
          <span className="qf-ac__ansnote">Change the page and submit it again; the agent keeps your earlier answer until then.</span>
        ) : waiting ? (
          <span className="qf-ac__ansnote">
            <span className="qf-ac__ansdot" aria-hidden />
            The agent waits for your answer: submit the page (or skip it).{state === 'draft' ? ' Your input so far is saved.' : ''}
          </span>
        ) : state === 'draft' ? (
          <span className="qf-ac__ansnote">Draft saved — not sent to the agent until you submit.</span>
        ) : (
          <span className="qf-ac__ansnote">Your answer is saved here; the agent reads it when you tell it to.</span>
        )}
        <span className="qf-ac__ansactions">
          {after === 'tell' && (
            <>
              <button className="qf-ac__htmlbtn qf-ac__htmlbtn--primary" data-testid="show-tell" onClick={tell} title="Put a short note into the message box (you send it)">
                Tell the agent
              </button>
            </>
          )}
          {final && !answer.readOnly && (
            <button className="qf-ac__htmlbtn qf-ac__htmlbtn--outline" data-testid="show-edit" onClick={() => answers.startEditing(page.id)}>
              {state === 'declined' ? 'Answer it' : 'Change answer'}
            </button>
          )}
          {after === 'tell' && (
            <button className="qf-ac__htmlbtn qf-ac__htmlbtn--icon" onClick={() => answers.dismissTell(page.id)} title="Don't tell the agent now" aria-label="Dismiss">
              ✕
            </button>
          )}
          {canSkip && (
            <button className="qf-ac__htmlbtn" data-testid="show-skip" onClick={() => void answers.skip(page.id)} title="Tell the agent you won't answer this page">
              Skip
            </button>
          )}
          {offerSubmit && !inOverlay && (
            <button className="qf-ac__htmlbtn qf-ac__htmlbtn--solid" data-testid="show-submit" onClick={() => postRef.current?.({ type: 'request-submit' })} title="Submit the page">
              {submit?.label || 'Submit'}
            </button>
          )}
        </span>
      </div>
    )
  const frames = loaded && attached && (
    <>
      {stale && <PageFrame key={`r${stale.rev}`} id={page.id} rev={stale.rev} main={false} html={stale.html} title={page.title} themeEl={themeEl} className="qf-ac__htmlframe--stale" />}
      <PageFrame
        key={`r${loaded.rev}`}
        id={page.id}
        rev={loaded.rev}
        main={!pip}
        html={loaded.html}
        title={page.title}
        themeEl={themeEl}
        onHeight={onHeight}
        visible={measured && !stale}
        onSubmitState={setSubmit}
        onReveal={onReveal}
        postRef={postRef}
        onTheme={onTheme}
        onRegion={pip ? setRegion : undefined}
        onEscape={pip && !pipView?.mini ? onEscape : undefined}
        inert={pipView?.mini}
        noScroll={pip}
        className={stale ? 'qf-ac__htmlframe--next' : undefined}
      />
    </>
  )
  return (
    <div
      ref={card}
      className={`qf-ac__card qf-ac__htmlcard${tile ? ' qf-ac__htmlcard--tile' : ''}${pip ? ' qf-ac__htmlcard--pip' : ''}${flash ? ' qf-ac__htmlcard--flash' : ''}${stuck ? ' qf-ac__htmlcard--stuck' : ''}${pinned ? ' qf-ac__htmlcard--pinned' : ''}`}
      data-kind="tool"
      data-tool="show"
      // A pinned copy is not "the card" of the page (tests and "Go there" look for that).
      data-render={pip ? undefined : page.id}
      data-pip-render={pip ? page.id : undefined}
      data-answer={state}
      data-waiting={waiting ? '1' : undefined}
      data-rev={loaded?.rev ?? undefined}
      data-pinned={pinned ? '1' : undefined}
    >
      {pip && renderHead
        ? renderHead({
            liveBadge,
            badge,
            feedback: feedbackButtons,
            pinned,
            togglePin,
            popOut: canFrame && loaded ? popOut : null,
            openFull: canFrame && loaded ? () => setFull(true) : null,
            revealFile: reveal,
            waiting,
            state,
          })
        : head(false)}
      {noteOpen && fb && <FeedbackNote rating={fb.rating} note={fb.note} onSave={saveNote} onClose={() => setNoteOpen(false)} />}
      {sandboxed ? (
        <p className="qf-ac__htmlnote">Pages can’t be shown inline while Agent Chat runs sandboxed. Use Show file and open it in a browser.</p>
      ) : error ? (
        <p className="qf-ac__htmlnote qf-ac__htmlnote--error">
          Couldn’t render “{page.title}”: {error}. Use Show file to open it.
        </p>
      ) : pip ? (
        <div className="qf-ac__pipview" style={pipView?.style} data-mini={pipView?.mini ? '1' : undefined}>
          <div className="qf-ac__pipinner" style={pipView?.innerStyle}>
            <div className="qf-ac__htmlbody" style={{ height }}>
              {near && frames}
            </div>
          </div>
          {!measured && !stale && <div className="qf-ac__htmlloading">Loading page…</div>}
        </div>
      ) : (
        <div className="qf-ac__htmlbody" style={tile ? undefined : { height }}>
          {near && frames}
          {!measured && !stale && <div className="qf-ac__htmlloading">Loading page…</div>}
        </div>
      )}
      {!(pip && pipView?.mini) && bar(false)}
      {full &&
        loaded &&
        attached &&
        // A window-wide overlay outside the chat's stacking context: a second instance of the page.
        createPortal(
          <div className="qf-ac__htmloverlay" onClick={(e) => e.target === e.currentTarget && setFull(false)} role="dialog" aria-label={page.title}>
            <div className="qf-ac__card qf-ac__htmlcard qf-ac__htmlcard--full" style={cardVars(card.current)}>
              {head(true)}
              <div className="qf-ac__htmlbody">
                <PageFrame key={`r${loaded.rev}`} id={page.id} rev={loaded.rev} main={false} html={loaded.html} title={page.title} themeEl={themeEl} onEscape={() => setFull(false)} />
              </div>
              {bar(true)}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

function PinIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path
        d="M9.8 1.8 14.2 6.2l-1.4.6-2.6 2.6.3 3-1 1-3.1-3.1-3.6 3.6M5.6 10.3 2.5 7.2l1-1 3 .3 2.6-2.6z"
        fill={on ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}
function PopIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path d="M9 2.5h4.5V7M13.5 2.5 8 8M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Feedback needs the plugin context and a loaded page. */
const canFrameFeedback = (ctx: PluginContext | undefined, t: FeedbackTarget | null): boolean => !!ctx && !!t

function Thumb({ down }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden style={down ? { transform: 'scale(1,-1)' } : undefined}>
      <path
        d="M5 7.2 7.6 2.4c.2-.4.7-.6 1.1-.4.6.3.9 1 .7 1.6L8.8 6.2h3.6c.9 0 1.6.8 1.4 1.7l-.9 4.6c-.1.7-.7 1.2-1.4 1.2H5M5 7.2v6.5M5 7.2H2.8c-.4 0-.8.4-.8.8v4.9c0 .4.4.8.8.8H5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** The optional note after a rating (saved with it; never sent to the agent). */
function FeedbackNote({ rating, note, onSave, onClose }: { rating: FeedbackRating; note: string; onSave: (note: string) => void; onClose: () => void }) {
  const [text, setText] = useState(note)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return (
    <div className="qf-ac__fbnote" data-testid="show-feedback-note">
      <label className="qf-ac__fbnote-l">
        {rating === 'up' ? 'What made this page good?' : 'What was wrong with this page?'} <span>Optional. Kept by QuadFlow for improving pages; the agent does not see it.</span>
        <textarea
          ref={ref}
          value={text}
          rows={2}
          maxLength={2000}
          placeholder={rating === 'up' ? 'e.g. clear choices, the preview helped' : 'e.g. options looked the same, too wide, hard to read'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSave(text)
            else if (e.key === 'Escape') onClose()
          }}
        />
      </label>
      <span className="qf-ac__fbnote-actions">
        <button className="qf-ac__htmlbtn" onClick={onClose}>
          Close
        </button>
        <button className="qf-ac__htmlbtn qf-ac__htmlbtn--solid" onClick={() => onSave(text)} data-testid="show-feedback-save">
          Save note
        </button>
      </span>
    </div>
  )
}

/** What the card says after a submit / skip. */
function Confirmation({ state, after, revision }: { state: 'submitted' | 'declined'; after: AfterAnswer; revision: number }) {
  const skipped = state === 'declined'
  const [title, sub] = skipped
    ? after === 'delivered'
      ? ['You skipped this page', 'The agent knows.']
      : after === 'sent'
        ? ['You skipped this page', 'The waiting agent is told now.']
        : ['You skipped this page', 'Answer it after all if you change your mind.']
    : after === 'delivered'
      ? ['The agent has your answer', `It read revision ${revision}.`]
      : after === 'sent'
        ? ['Sent to the agent', 'It was waiting and receives your answer now.']
        : after === 'told'
          ? ['Answer submitted', 'You told the agent about it.']
          : after === 'tell'
            ? ['Answer submitted', 'No agent is waiting for it: tell the agent so it reads your answer.']
            : ['Answer saved', 'The agent reads it when you tell it to.']
  return (
    <span className={`qf-ac__ansdone qf-ac__ansdone--${skipped ? 'skipped' : after}`} data-testid="show-confirm" role="status">
      <span className="qf-ac__ansdone-icon" aria-hidden>
        {skipped ? '–' : after === 'sent' ? '↗' : '✓'}
      </span>
      <span className="qf-ac__ansdone-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
    </span>
  )
}

/** The nearest scrolling ancestor (the chat's list). */
function scrollParent(el: HTMLElement | null | undefined): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if ((o === 'auto' || o === 'scroll' || o === 'overlay') && p.scrollHeight > p.clientHeight) return p
  }
  return null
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


/** Width the page is laid out at in a thumbnail (then scaled down to the card). */
const THUMB_WIDTH = 760
/** Thumbnails mounted at once at most (the rest wait until one goes): pages run scripts. */
let thumbsLive = 0
const thumbQueue: (() => void)[] = []
const MAX_THUMBS = 24

/**
 * A page as a small live picture (the gallery): rendered at {@link THUMB_WIDTH} px in the same
 * sandboxed frame as the chat, scaled to the box, not interactive. Mounted only while near the
 * viewport. Shows the saved answer and pushed data like the chat does.
 */
export function PageThumb(p: { page: ShownPage; env: { projectRoot: string | null; home: string | null }; rev?: number; title: string }) {
  const paths = usePaths()
  const ctx = paths?.ctx
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [near, setNear] = useState(false)
  const [slot, setSlot] = useState(false)
  const [html, setHtml] = useState<string | null>(null)
  const [scale, setScale] = useState(0.35)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') return setNear(true)
    const io = new IntersectionObserver((es) => setNear(es.some((e) => e.isIntersecting)), { rootMargin: '300px 0px' })
    io.observe(el)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setScale(el.clientWidth / THUMB_WIDTH || 0.35)) : null
    ro?.observe(el)
    setScale(el.clientWidth / THUMB_WIDTH || 0.35)
    return () => {
      io.disconnect()
      ro?.disconnect()
    }
  }, [])
  // A slot among the live thumbnails while near.
  useEffect(() => {
    if (!near) return
    let mine = false
    const take = () => {
      mine = true
      thumbsLive++
      setSlot(true)
    }
    if (thumbsLive < MAX_THUMBS) take()
    else thumbQueue.push(take)
    return () => {
      const i = thumbQueue.indexOf(take)
      if (i >= 0) thumbQueue.splice(i, 1)
      if (mine) {
        thumbsLive--
        setSlot(false)
        thumbQueue.shift()?.()
      }
    }
  }, [near])
  const { page, rev = 0 } = p
  const { projectRoot, home } = p.env
  useEffect(() => {
    if (!slot || !ctx || html !== null) return
    let on = true
    loadPage(ctx, page, { projectRoot, home }, rev).then(
      (r) => on && setHtml(r.html),
      () => on && setFailed(true),
    )
    return () => {
      on = false
    }
    // The page by id: a parent's new object for the same page does not restart the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, ctx, page.id, page.file, projectRoot, home, rev, html])
  useEffect(() => setHtml(null), [rev])
  useLayoutEffect(() => {
    if (!slot || html === null) return
    let sent = false
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return
      const m = readMessage(e.data)
      if (m?.type === 'ready' && !sent) {
        sent = true
        const el = box.current
        const t = el ? readTheme(el) : { mode: 'dark' as ThemeMode, tokens: DEFAULT_TOKENS.dark }
        const snap = answers.snapshot(page.id)
        const init: PageInit = { answer: answers.pageAnswer(snap?.file ?? null), editing: false, scrollY: 0, readOnly: 'A preview.', data: liveSnapshot(page.id).data }
        frame.current.contentWindow?.postMessage({ __qfRender: 1, type: 'load', html: buildPageHtml(html, t.mode, t.tokens, 4000, init, PAGE_ASSETS) }, '*')
      } else if (m?.type === 'height') setReady(true)
    }
    window.addEventListener('message', onMessage)
    const t = window.setTimeout(() => setReady(true), 2500)
    // Follow the chat's light / dark mode and palette, like the chat's own frames.
    let lastCss = ''
    const follow = () => {
      const el = box.current
      if (!sent || !el) return
      const th = readTheme(el)
      const css = themeCss(th.mode, th.tokens)
      if (css === lastCss) return
      lastCss = css
      frame.current?.contentWindow?.postMessage({ __qfRender: 1, type: 'theme', css, mode: th.mode }, '*')
    }
    const mo = new MutationObserver(follow)
    const root = box.current?.closest('[data-ac-mode]')
    if (root) mo.observe(root, { attributes: true, attributeFilter: ['style', 'data-ac-mode'] })
    mo.observe(document.documentElement, { attributes: true })
    return () => {
      window.removeEventListener('message', onMessage)
      window.clearTimeout(t)
      mo.disconnect()
    }
  }, [slot, html, page.id])
  return (
    <div ref={box} className={`qf-ac__thumbbox${ready ? ' qf-ac__thumbbox--ready' : ''}`} aria-hidden data-state={`${near ? 'near ' : ''}${slot ? 'slot ' : ''}${html !== null ? 'html' : ''}`}>
      {slot && html !== null && !failed && (
        <iframe
          ref={frame}
          className="qf-ac__thumbframe"
          src={frameUrl()}
          title={p.title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          tabIndex={-1}
          scrolling="no"
          style={{ width: THUMB_WIDTH, height: Math.ceil((box.current?.clientHeight ?? 200) / scale) + 2, transform: `scale(${scale})` }}
        />
      )}
      {(!ready || failed) && <span className="qf-ac__thumbph">{failed ? 'Page not found' : ''}</span>}
    </div>
  )
}
