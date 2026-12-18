/**
 * "Now playing" when the song changes: a card with the cover in the corner of QuadFlow's window
 * (trusted plugins share that document), or QuadFlow's own toast (sandboxed, or when chosen).
 * Setting `songNotice`: card | toast | off; `songNoticeWhen`: hidden (only while no Music tile is
 * visible) | always.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { formatTime } from './sources'
import { lengthOf, next, usePlayer } from './player'

let card: HTMLDivElement | null = null
let hideTimer = 0
let hovering = false
/** Music tiles that are on screen (each tile counts itself in while visible). */
let visibleTiles = 0

export function tileVisible(on: boolean): void {
  visibleTiles = Math.max(0, visibleTiles + (on ? 1 : -1))
}

export function bindNowPlaying(ctx: PluginContext): () => void {
  let first = true
  const unsub = usePlayer.subscribe((s, prev) => {
    if (s.current === prev.current || !s.current) return
    // the song restored at start-up is not news
    if (first && !s.playing && !s.loading) {
      first = false
      return
    }
    first = false
    const mode = ctx.settings.get<string>('songNotice') ?? 'card'
    if (mode === 'off') return
    if ((ctx.settings.get<string>('songNoticeWhen') ?? 'hidden') === 'hidden' && visibleTiles > 0) return
    const t = s.tracks.find((x) => x.key === s.current)
    if (!t) return
    if (mode === 'card' && richToasts(ctx)) showRichToast(ctx)
    else if (mode === 'card' && ctx.plugin.isolation === 'trusted' && typeof document !== 'undefined') showCard(ctx)
    else ctx.notifications.toast({ title: `♪ ${t.title}`, body: t.artist, kind: 'info', action: { label: 'Skip', command: 'music/next' } })
  })
  // the cover and colors arrive a moment after the song: refresh an open card
  const unsubCover = usePlayer.subscribe((s, prev) => {
    if (s.cover === prev.cover && s.palette === prev.palette) return
    if (card) fill(ctx)
    if (richShownFor && richShownFor === s.current && Date.now() - richShownAt < 3000) showRichToast(ctx)
  })
  return () => {
    unsub()
    unsubCover()
    card?.remove()
    card = null
    window.clearTimeout(hideTimer)
  }
}

/** QuadFlow 1.14+ draws rich toasts (images, colors, buttons) itself. */
const richToasts = (ctx: PluginContext) => ctx.api.has('notifications.dismissToast')

let richShownFor: string | null = null
let richShownAt = 0

/** The now-playing toast in QuadFlow's own toast stack (same id: updated in place). */
function showRichToast(ctx: PluginContext): void {
  const s = usePlayer.getState()
  const t = s.tracks.find((x) => x.key === s.current)
  if (!t) return
  if (richShownFor !== s.current) richShownAt = Date.now()
  richShownFor = s.current
  const len = lengthOf(t)
  ctx.notifications.toast({
    id: 'now-playing',
    variant: 'media',
    label: 'Now playing',
    title: t.title,
    subtitle: [t.artist, len ? formatTime(len) : ''].filter(Boolean).join(' · '),
    image: s.cover ?? t.coverUrl ?? undefined,
    accent: s.palette.accent,
    accent2: s.palette.accent2,
    actions: [
      { label: s.playing ? 'Pause' : 'Play', command: 'music/play-pause', icon: s.playing ? 'pause' : 'play', keepOpen: true },
      { label: 'Next song', command: 'music/next', icon: 'skip-next', primary: true, keepOpen: true },
    ],
    click: { command: 'music/open-player' },
    duration: 6000,
    countdown: true,
  })
}

function showCard(ctx: PluginContext): void {
  if (!card) {
    card = document.createElement('div')
    card.className = 'qf-music-np'
    card.setAttribute('role', 'status')
    card.addEventListener('mouseenter', () => {
      hovering = true
      window.clearTimeout(hideTimer)
    })
    card.addEventListener('mouseleave', () => {
      hovering = false
      scheduleHide()
    })
    document.body.appendChild(card)
  }
  fill(ctx)
  card.classList.remove('is-out')
  void card.offsetWidth // restart the entrance animation
  card.classList.add('is-in')
  scheduleHide()
}

function scheduleHide(): void {
  window.clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => {
    if (hovering || !card) return
    card.classList.remove('is-in')
    card.classList.add('is-out')
  }, 5500)
}

function fill(ctx: PluginContext): void {
  if (!card) return
  const s = usePlayer.getState()
  const t = s.tracks.find((x) => x.key === s.current)
  if (!t) return
  card.style.setProperty('--np-accent', s.palette.accent)
  card.style.setProperty('--np-accent2', s.palette.accent2)
  card.style.setProperty('--np-base', s.palette.base)
  card.replaceChildren()
  const art = document.createElement('div')
  art.className = 'qf-music-np__art'
  const src = s.cover ?? t.coverUrl
  if (src) {
    const img = document.createElement('img')
    img.src = src
    img.alt = ''
    art.appendChild(img)
  }
  const text = document.createElement('div')
  text.className = 'qf-music-np__text'
  const label = document.createElement('div')
  label.className = 'qf-music-np__label'
  label.textContent = 'Now playing'
  const title = document.createElement('div')
  title.className = 'qf-music-np__title'
  title.textContent = t.title
  const sub = document.createElement('div')
  sub.className = 'qf-music-np__sub'
  const len = lengthOf(t)
  sub.textContent = [t.artist, len ? formatTime(len) : ''].filter(Boolean).join(' · ')
  text.append(label, title, sub)
  const skip = document.createElement('button')
  skip.className = 'qf-music-np__skip'
  skip.title = 'Next song'
  skip.setAttribute('aria-label', 'Next song')
  skip.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l10 7-10 7zM17 5h2v14h-2z"/></svg>'
  skip.addEventListener('click', (e) => {
    e.stopPropagation()
    next()
  })
  const bar = document.createElement('div')
  bar.className = 'qf-music-np__bar'
  card.append(art, text, skip, bar)
  card.onclick = () => {
    void ctx.ui.openTile('player').catch(() => undefined)
    card?.classList.remove('is-in')
    card?.classList.add('is-out')
  }
}
