import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PluginContext, TileProps } from '@quadflow/plugin-api'
import { ConfirmDialog, Spinner } from '@quadflow/ui'
import {
  assignIds,
  cellToSquare,
  isLightSquare,
  moveCues,
  moveRows,
  opponentName,
  pieceName,
  recordText,
  type OpponentsList,
  type OpponentSummary,
  reviewKey,
  squareToCell,
  statusText,
  targetsFrom,
  type GameView,
  type LegalMove,
  type Side,
} from './model'
import { BOARD_THEMES, opponentAvatar, PIECE_SETS, pieceSet } from './pieces'
import { playMove, playSound, preloadSounds } from './sounds'
import { OpponentDialog } from './Opponents'

const LEVEL_NAMES = ['Beginner', 'Casual', 'Club', 'Strong', 'Strongest']

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** A new game with the chosen opponent (settings `opponent`: bot | agent, plus the selected agent opponent). */
export async function startNewGame(ctx: PluginContext, opponentId?: string | null): Promise<GameView> {
  return ctx.sidecar.request<GameView>('newGame', {
    player: String(ctx.settings.get('playAs') ?? 'white'),
    level: Number(ctx.settings.get('level') ?? 3),
    opponent: String(ctx.settings.get('opponent') ?? 'bot'),
    ...(opponentId ? { opponentId } : {}),
  })
}

/**
 * What a freshly started agent is told: only where to look. Its character, rules and memory come
 * from the game itself (`quadflow chess join` prints the briefing), so any session can take a seat.
 */
const AGENT_PROMPT =
  "Let's play chess. I play in QuadFlow's Chess tile; you play through the `quadflow chess` command. " +
  'Run `quadflow chess join` now and follow what it tells you — it says who you are and how to play.'

/** Start the agent that plays this opponent (its provider when installed, else the default one). */
async function launchAgent(ctx: PluginContext, provider: string | null | undefined, model?: string | null) {
  const providers = await ctx.agents.providers()
  const p = providers.find((x) => x.id === provider) ?? providers.find((x) => x.isDefault) ?? providers[0]
  if (!p) throw new Error('No coding agent is set up in QuadFlow.')
  await ctx.agents.launch({ providerId: p.id, model: p.id === provider && model ? model : null, prompt: AGENT_PROMPT, autoSubmit: true, placement: 'split-active', title: 'Chess opponent' })
}

const PROVIDER_NAMES: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }

/** A past position shown while reviewing the game with the arrow keys (sidecar `peek`). */
interface Snapshot {
  ply: number
  board: { square: string; piece: string }[]
  lastMove: { from: string; to: string } | null
  san: string | null
  check: string | null
}

interface Drag {
  from: string
  piece: string
  pointerId: number
  startX: number
  startY: number
  x: number
  y: number
  moved: boolean
  /** The piece was already selected when the press started: a plain click deselects it. */
  wasSelected: boolean
}

// ---- small inline icons (the UI kit has no chess-ish ones) ----
const I = {
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  flip: 'M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4',
  flag: 'M4 22V4m0 0h13l-2 4 2 4H4',
  plus: 'M12 5v14M5 12h14',
  first: 'M6 5v14M18 6l-7 6 7 6',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  last: 'M18 5v14M6 6l7 6-7 6',
  sliders: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4',
}
function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function Tool(props: { icon: string; label: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      className={`qfp-chess__tool${props.active ? ' is-active' : ''}`}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.label}
    >
      <Glyph d={props.icon} />
      <span>{props.label}</span>
    </button>
  )
}

function Segmented<V extends string>(props: {
  label: string
  value: V
  options: { value: V; label: ReactNode; title?: string }[]
  onChange: (v: V) => void
}) {
  return (
    <div className="qfp-chess__seg" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          title={o.title}
          className={o.value === props.value ? 'is-on' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}


export function ChessTile({ ctx, instance, setState }: TileProps) {
  const [view, setView] = useState<GameView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [promotion, setPromotion] = useState<LegalMove[] | null>(null)
  const [confirmResign, setConfirmResign] = useState(false)
  const [showLook, setShowLook] = useState(false)
  const [review, setReview] = useState<Snapshot | null>(null)
  const [flipped, setFlipped] = useState(() => {
    const s = instance.state
    return !!(s && typeof s === 'object' && !Array.isArray(s) && s.flipped === true)
  })
  const [showLegal, setShowLegal] = useState(() => ctx.settings.get('showLegalMoves') !== false)
  const [showCoords, setShowCoords] = useState(() => ctx.settings.get('showCoordinates') !== false)
  const [playAs, setPlayAs] = useState(() => String(ctx.settings.get('playAs') ?? 'white'))
  const [setId, setSetId] = useState(() => String(ctx.settings.get('pieceSet') ?? 'original'))
  const [board, setBoard] = useState(() => String(ctx.settings.get('boardTheme') ?? 'wood'))
  const [sound, setSound] = useState(() => ctx.settings.get('sounds') !== false)
  const [opponentPick, setOpponentPick] = useState(() => String(ctx.settings.get('opponent') ?? 'bot'))
  const [opps, setOpps] = useState<OpponentsList | null>(null)
  const [showOpps, setShowOpps] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [draft, setDraft] = useState('')
  const chatRef = useRef<HTMLDivElement>(null)
  const heardChat = useRef<string | null>(null)
  const PIECE_URLS = pieceSet(setId).urls

  const rootRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const peekSeq = useRef(0)
  const movesRef = useRef<HTMLDivElement>(null)
  const idsRef = useRef(new Map<string, { id: string; piece: string }>())
  const idCounter = useRef(0)
  const botPending = useRef(false)
  const lastHeard = useRef<{ plies: number; status: string } | null>(null)
  const soundRef = useRef(sound)
  soundRef.current = sound

  // Load the game, follow changes from other tiles and settings.
  useEffect(() => {
    let alive = true
    ctx.sidecar
      .request<GameView>('state', undefined, { timeoutMs: 15_000 })
      .then((v) => alive && setView(v))
      .catch((e) => alive && setError(errorText(e)))
    const offState = ctx.sidecar.onNotification('state', (v) => setView(v as unknown as GameView))
    const offThinking = ctx.sidecar.onNotification('thinking', (t) =>
      setView((v) => (v ? { ...v, thinking: t === true } : v)),
    )
    const offSettings = ctx.settings.onDidChange((key, value) => {
      if (key === 'showLegalMoves') setShowLegal(value !== false)
      if (key === 'showCoordinates') setShowCoords(value !== false)
      if (key === 'playAs') setPlayAs(String(value))
      if (key === 'pieceSet') setSetId(String(value))
      if (key === 'boardTheme') setBoard(String(value))
      if (key === 'sounds') setSound(value !== false)
      if (key === 'opponent') setOpponentPick(String(value))
      if (key === 'level') void ctx.sidecar.request<GameView>('setLevel', { level: Number(value) }).then(setView)
    })
    return () => {
      alive = false
      offState()
      offThinking()
      offSettings()
    }
  }, [ctx])

  // Sounds: one per new move, one when the game ends. Nothing on first load.
  useEffect(() => {
    if (!view) return
    const prev = lastHeard.current
    lastHeard.current = { plies: view.history.length, status: view.status }
    if (!prev || !soundRef.current) return
    const vol = 0.7
    if (view.history.length === 0 && prev.plies > 0 && view.status === 'playing') {
      playSound('start', vol)
      return
    }
    if (view.history.length > prev.plies) playMove(moveCues(view.history[view.history.length - 1].san), vol)
    if (view.status !== 'playing' && prev.status === 'playing') {
      const kind = view.winner ? (view.winner === view.player ? 'win' : 'lose') : 'draw'
      setTimeout(() => playSound(kind, vol), 220)
    }
  }, [view])

  // A new line from the agent: a soft chime; keep the newest line in view.
  useEffect(() => {
    if (!view) return
    // Chime only when the newest line itself changes: the view is re-sent unchanged every few
    // seconds, and once the chat is full (the last 20 lines) its length stops growing.
    const last = view.chat[view.chat.length - 1]
    const key = last ? `${view.chat.length}|${last.from}|${last.ply}|${last.text}` : ''
    const prev = heardChat.current
    heardChat.current = key
    const el = chatRef.current
    if (el) el.scrollTop = el.scrollHeight
    if (prev !== null && key !== prev && last && last.from === 'agent' && soundRef.current) {
      playSound('message', 0.6)
    }
  }, [view?.chat])

  // The saved agent opponents (for the picker row), refreshed when the game changes.
  useEffect(() => {
    void ctx.sidecar
      .request<OpponentsList>('opponents')
      .then(setOpps)
      .catch(() => undefined)
  }, [ctx, view?.opponentProfile, showOpps])

  // Decode the sound files early; leave review mode when the game moves on.
  useEffect(() => preloadSounds(), [])
  useEffect(() => {
    peekSeq.current++
    setReview(null)
  }, [view?.history.length, view?.fen])

  // The bot's turn: ask the sidecar to move.
  useEffect(() => {
    if (!view || view.opponent !== 'bot' || view.status !== 'playing' || view.turn === view.player || view.thinking || botPending.current)
      return
    botPending.current = true
    ctx.sidecar
      .request<GameView>('botMove', undefined, { timeoutMs: 20_000 })
      .then(setView)
      .catch((e) => {
        if (!errorText(e).includes('already thinking')) setError(errorText(e))
      })
      .finally(() => {
        botPending.current = false
      })
  }, [ctx, view])

  // Keep the latest move in view.
  useEffect(() => {
    const el = movesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [view?.history.length])

  const bottom: Side = useMemo(() => {
    const p = view?.player ?? 'white'
    return flipped ? (p === 'white' ? 'black' : 'white') : p
  }, [view?.player, flipped])

  const shown = review ?? (view ? { board: view.board, lastMove: view.lastMove, check: view.check } : null)

  const pieces = useMemo(() => {
    if (!shown) return new Map<string, { id: string; piece: string }>()
    const ids = assignIds(idsRef.current, shown.board, shown.lastMove, () => `p${idCounter.current++}`)
    idsRef.current = ids
    return ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.board, shown?.lastMove])

  // Moving is only possible on the live position.
  const myTurn = !!view && !review && view.status === 'playing' && view.turn === view.player
  const targets = useMemo(
    () => (view && selected ? targetsFrom(view.legal, selected) : new Map<string, LegalMove[]>()),
    [view, selected],
  )
  const movable = useMemo(() => new Set(view?.legal.map((m) => m.from) ?? []), [view])

  const run = useCallback(async (p: Promise<GameView>) => {
    setError(null)
    try {
      setView(await p)
    } catch (e) {
      setError(errorText(e))
    }
  }, [])

  const newGame = useCallback(() => void run(startNewGame(ctx, opps?.selected)), [ctx, run, opps?.selected])

  /** Show the position after `ply` moves, or the live game (null). Changes nothing in the game. */
  const goTo = useCallback(
    (ply: number | null) => {
      if (!view) return
      const seq = ++peekSeq.current
      setSelected(null)
      setPromotion(null)
      const from = review?.ply ?? view.history.length
      if (ply === null || ply >= view.history.length) {
        setReview(null)
        if (soundRef.current && from < view.history.length) playSound('move', 0.5)
        return
      }
      void ctx.sidecar
        .request<Snapshot>('peek', { ply })
        .then((snap) => {
          if (seq !== peekSeq.current) return
          setReview(snap)
          if (!soundRef.current) return
          if (snap.ply > from && snap.san) playMove(moveCues(snap.san), 0.6)
          else if (snap.ply < from) playSound('move', 0.45)
        })
        .catch((e) => setError(errorText(e)))
    },
    [ctx, view, review],
  )

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!view || promotion || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape' && review) {
      e.preventDefault()
      return goTo(null)
    }
    const next = reviewKey(e.key, review?.ply ?? null, view.history.length)
    if (next === undefined) return
    e.preventDefault()
    if (next !== (review?.ply ?? null)) goTo(next)
  }

  const play = useCallback(
    (moves: LegalMove[]) => {
      setSelected(null)
      if (moves.length > 1) {
        setPromotion(moves)
        return
      }
      void run(ctx.sidecar.request<GameView>('move', { uci: moves[0].uci }))
    },
    [ctx, run],
  )

  const squareAt = useCallback(
    (clientX: number, clientY: number): string | null => {
      const el = boardRef.current
      if (!el) return null
      const r = el.getBoundingClientRect()
      const col = Math.floor(((clientX - r.left) / r.width) * 8)
      const row = Math.floor(((clientY - r.top) / r.height) * 8)
      if (col < 0 || col > 7 || row < 0 || row > 7) return null
      return cellToSquare(col, row, bottom)
    },
    [bottom],
  )

  const clickSquare = useCallback(
    (sq: string) => {
      if (!view || !myTurn) return
      if (selected && targets.has(sq)) return play(targets.get(sq)!)
      if (movable.has(sq)) setSelected(sq === selected ? null : sq)
      else {
        if (selected && sound) playSound('illegal', 0.4)
        setSelected(null)
      }
    },
    [view, myTurn, selected, targets, movable, play, sound],
  )

  const onPointerDown = (e: React.PointerEvent) => {
    // Keep keyboard focus in the tile so the arrow keys work after a click.
    rootRef.current?.focus({ preventScroll: true })
    if (e.button !== 0 || !view) return
    if (review) {
      // A click on the board while reviewing returns to the game.
      goTo(null)
      return
    }
    if (!myTurn) return
    const sq = squareAt(e.clientX, e.clientY)
    if (!sq) return
    const p = pieces.get(sq)
    if (selected && targets.has(sq)) {
      e.preventDefault()
      return clickSquare(sq)
    }
    if (!p || !movable.has(sq)) return clickSquare(sq)
    e.preventDefault()
    boardRef.current?.setPointerCapture(e.pointerId)
    const wasSelected = selected === sq
    setSelected(sq)
    setDrag({ from: sq, piece: p.piece, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false, wasSelected })
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4
    setDrag({ ...drag, x: e.clientX, y: e.clientY, moved })
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    boardRef.current?.releasePointerCapture(e.pointerId)
    const to = squareAt(e.clientX, e.clientY)
    setDrag(null)
    if (!drag.moved) {
      if (drag.wasSelected) setSelected(null)
      return
    }
    const ms = to ? targetsFrom(view?.legal ?? [], drag.from).get(to) : undefined
    if (ms) play(ms)
    else if (to && to !== drag.from && sound) playSound('illegal', 0.4)
  }

  const flip = () => {
    setFlipped((f) => {
      setState({ flipped: !f })
      return !f
    })
  }

  if (error && !view) {
    return (
      <div className="qfp-chess">
        <div className="qfp-chess__center">
          <p className="qfp-chess__error">Could not start the chess engine: {error}</p>
          <button
            type="button"
            className="qfp-chess__btn is-primary"
            onClick={() => {
              setError(null)
              void ctx.sidecar
                .restart()
                .then(() => ctx.sidecar.request<GameView>('state', undefined, { timeoutMs: 15_000 }))
                .then(setView)
                .catch((e) => setError(errorText(e)))
            }}
          >
            Restart engine
          </button>
        </div>
      </div>
    )
  }
  if (!view) {
    return (
      <div className="qfp-chess">
        <div className="qfp-chess__center">
          <Spinner />
        </div>
      </div>
    )
  }

  const status = statusText(view)
  const over = view.status !== 'playing'
  const top: Side = bottom === 'white' ? 'black' : 'white'
  const rows = moveRows(view.history, startsWithBlack(view))
  // The dragged piece sits centred under the pointer. Measured as a fraction of the board and
  // applied as % of the piece (1/8 of the board), so it stays exact at any UI scale or zoom.
  const dragOffset = (() => {
    if (!drag || !boardRef.current) return null
    const r = boardRef.current.getBoundingClientRect()
    if (!r.width || !r.height) return null
    const fx = Math.min(1, Math.max(0, (drag.x - r.left) / r.width))
    const fy = Math.min(1, Math.max(0, (drag.y - r.top) / r.height))
    return { x: fx * 800 - 50, y: fy * 800 - 50 }
  })()

  const nextOpp: OpponentSummary | null =
    opponentPick === 'agent' ? (opps?.opponents.find((o) => o.id === opps.selected) ?? opps?.opponents[0] ?? null) : null

  // Before the first move, the board is already set up: a button only when the choices differ.
  const setupChanged =
    (opponentPick === 'bot') !== (view.opponent === 'bot') ||
    (opponentPick === 'agent' && !!opps?.selected && opps.selected !== view.opponentProfile?.id) ||
    (playAs !== 'random' && playAs !== view.player)

  // Opponent and color for the next game (in the setup box before the first move, and in the
  // end-of-game card).
  const setup = (
    <div className="qfp-chess__setup">
      <button type="button" className="qfp-chess__opprow" onClick={() => setShowOpps(true)} title="Choose or edit your opponent">
        <img src={nextOpp ? opponentAvatar(nextOpp) : PIECE_URLS.bK} alt="" />
        <span>
          <strong>{nextOpp ? nextOpp.name : `Bot · ${LEVEL_NAMES[(Number(ctx.settings.get('level') ?? 3) || 3) - 1]}`}</strong>
          <small>
            {nextOpp
              ? [nextOpp.personaLabel, recordText(nextOpp.record) || 'new rival'].join(' · ')
              : 'built-in bot'}
          </small>
        </span>
        <em>Change</em>
      </button>
      <Segmented
        label="Your color in the next game"
        value={playAs}
        options={[
          { value: 'white', label: 'White' },
          { value: 'black', label: 'Black' },
          { value: 'random', label: 'Random' },
        ]}
        onChange={(v) => {
          setPlayAs(v)
          void ctx.settings.set('playAs', v)
        }}
      />
    </div>
  )

  // A player strip: who, the pieces they took and their material lead.
  const strip = (side: Side) => {
    const taken = side === 'white' ? view.captured.black : view.captured.white
    const lead = side === 'white' ? view.material : -view.material
    const isYou = side === view.player
    const toMove = !over && view.turn === side
    return (
      <div className={`qfp-chess__strip${toMove ? ' is-turn' : ''}`}>
        <span className={`qfp-chess__avatar is-${side}${!isYou && view.opponent === 'agent' ? ' is-agent' : ''}`}>
          <img src={!isYou && view.opponent === 'agent' ? opponentAvatar(view.opponentProfile, view.agentProvider) ?? PIECE_URLS.bK : PIECE_URLS[side === 'white' ? 'wK' : 'bK']} alt="" />
        </span>
        <span className="qfp-chess__name">
          {isYou ? 'You' : opponentName(view)}
          <small>
            {isYou
              ? side
              : view.opponent === 'agent'
                ? `${view.opponentProfile?.personaLabel ?? providerLabel(view.agentProvider)} · ${side}`
                : `${LEVEL_NAMES[view.level - 1]} · ${side}`}
          </small>
        </span>
        {toMove && !isYou && (view.thinking || (view.opponent === 'agent' && !!view.agentName)) && <Spinner size="sm" />}
        <span className="qfp-chess__taken" aria-label={`${isYou ? 'You' : opponentName(view)} captured`}>
          {taken.map((p, i) => (
            <img key={i} src={PIECE_URLS[p]} alt={pieceName(p)} />
          ))}
          {lead > 0 && <span className="qfp-chess__lead">+{lead}</span>}
        </span>
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={`qfp-chess qfp-chess--board-${board}${review ? ' is-reviewing' : ''}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className={`qfp-chess__layout${view.opponent === 'agent' ? ' has-chat' : ''}${over || view.history.length === 0 ? ' is-over' : ''}`}>
        {view.opponent === 'agent' && (
          <div className="qfp-chess__chat">
            <div className="qfp-chess__lines" ref={chatRef} aria-live="polite" aria-label="Chat with your opponent">
              {view.chat.length === 0 ? (
                <p className="qfp-chess__chathint">
                  {view.agentName ? `${view.agentName} can talk to you here. Say hi!` : 'Your agent opponent can talk to you here.'}
                </p>
              ) : (
                view.chat.map((m, i) => (
                  <div key={i} className={`qfp-chess__line is-${m.from}`}>
                    {m.from === 'agent' && <img className="qfp-chess__face" src={opponentAvatar(view.opponentProfile, view.agentProvider)} alt="" />}
                    <span className="qfp-chess__bubble">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            <form
              className="qfp-chess__say"
              onSubmit={(e) => {
                e.preventDefault()
                const text = draft.trim()
                if (!text) return
                setDraft('')
                void run(ctx.sidecar.request<GameView>('say', { text }))
              }}
            >
              <input
                value={draft}
                maxLength={400}
                placeholder={`Say something to ${opponentName(view)}…`}
                onChange={(e) => setDraft(e.target.value)}
                // Arrow keys move the caret here, not through the game.
                onKeyDown={(e) => e.stopPropagation()}
                aria-label="Message to your opponent"
              />
              <button type="submit" className="qfp-chess__btn" disabled={!draft.trim()}>
                Send
              </button>
            </form>
          </div>
        )}
        <section className="qfp-chess__play">
          {strip(top)}
          <div
            ref={boardRef}
            className={`qfp-chess__board${drag?.moved ? ' is-dragging' : ''}`}
            role="grid"
            aria-label="Chess board"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            {Array.from({ length: 64 }, (_, i) => {
              const col = i % 8
              const row = Math.floor(i / 8)
              const sq = cellToSquare(col, row, bottom)
              const isTarget = targets.has(sq)
              const occupied = pieces.has(sq)
              const cls = [
                'qfp-chess__sq',
                isLightSquare(sq) ? 'is-light' : 'is-dark',
                shown?.lastMove && (shown.lastMove.from === sq || shown.lastMove.to === sq) ? 'is-last' : '',
                selected === sq ? 'is-selected' : '',
                shown?.check === sq ? 'is-check' : '',
                isTarget && showLegal ? (occupied ? 'is-capture' : 'is-target') : '',
                myTurn && movable.has(sq) ? 'is-movable' : '',
                drag?.moved && isTarget && squareAt(drag.x, drag.y) === sq ? 'is-hover' : '',
              ]
                .filter(Boolean)
                .join(' ')
              const p = pieces.get(sq)
              return (
                <button
                  key={sq}
                  type="button"
                  className={cls}
                  style={{ gridColumn: col + 1, gridRow: row + 1 }}
                  aria-label={`${sq}${p ? `, ${pieceName(p.piece)}` : ''}${isTarget ? ', move here' : ''}`}
                  onClick={(e) => {
                    // Pointer users are handled on the board; this is for the keyboard.
                    if (e.detail === 0) clickSquare(sq)
                  }}
                  tabIndex={myTurn && (movable.has(sq) || isTarget) ? 0 : -1}
                >
                  {showCoords && col === 0 && <span className="qfp-chess__rank">{sq[1]}</span>}
                  {showCoords && row === 7 && <span className="qfp-chess__file">{sq[0]}</span>}
                </button>
              )
            })}
            {[...pieces.entries()].map(([sq, p]) => {
              const { col, row } = squareToCell(sq, bottom)
              const dragging = !!drag && drag.from === sq
              return (
                <img
                  key={p.id}
                  src={PIECE_URLS[p.piece]}
                  alt=""
                  draggable={false}
                  className={`qfp-chess__piece${dragging ? ' is-dragged' : ''}`}
                  style={
                    dragging && dragOffset
                      ? // scale() after translate() grows the piece in place; the CSS `scale` property would
                        // also scale the translation and push the piece away from the pointer.
                        { transform: `translate(${dragOffset.x}%, ${dragOffset.y}%) scale(1.1)`, transition: 'none' }
                      : { transform: `translate(${col * 100}%, ${row * 100}%)` }
                  }
                />
              )
            })}
            {promotion && (
              <div className="qfp-chess__overlay" onPointerDown={(e) => e.stopPropagation()}>
                <div className="qfp-chess__card">
                  <h2>Promote to</h2>
                  <div className="qfp-chess__promo">
                    {['q', 'r', 'b', 'n'].map((r) => {
                      const m = promotion.find((x) => x.promotion === r)
                      if (!m) return null
                      const code = `${view.player === 'white' ? 'w' : 'b'}${r.toUpperCase()}`
                      return (
                        <button
                          key={r}
                          type="button"
                          aria-label={pieceName(code)}
                          onClick={() => {
                            setPromotion(null)
                            void run(ctx.sidecar.request<GameView>('move', { uci: m.uci }))
                          }}
                        >
                          <img src={PIECE_URLS[code]} alt="" />
                        </button>
                      )
                    })}
                  </div>
                  <button type="button" className="qfp-chess__btn is-ghost" onClick={() => setPromotion(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
          {strip(bottom)}
        </section>

        <aside className="qfp-chess__panel">
          {review ? (
            <div className="qfp-chess__status is-review" role="status">
              <span className="qfp-chess__light is-review" />
              <div>
                <strong>
                  {review.ply === 0
                    ? 'Reviewing the start'
                    : `Reviewing ${Math.ceil(review.ply / 2)}${review.ply % 2 === 1 ? '.' : '…'} ${review.san ?? ''}`}
                </strong>
                <span>
                  Move {review.ply} of {view.history.length} · Esc returns
                </span>
              </div>
              <button type="button" className="qfp-chess__btn is-primary is-small" onClick={() => goTo(null)}>
                Back
              </button>
            </div>
          ) : (
            <div className={`qfp-chess__status is-${status.tone}`} role="status" aria-live="polite">
              <span className={`qfp-chess__light${myTurn ? ' is-you' : ''}${over ? ' is-over' : ''}`} />
              <div>
                <strong>{status.title}</strong>
                {status.detail && <span>{status.detail}</span>}
              </div>
            </div>
          )}

          <div className="qfp-chess__tools">
            <Tool icon={I.undo} label="Undo" disabled={!view.canUndo || view.thinking} onClick={() => void run(ctx.sidecar.request<GameView>('undo'))} />
            <Tool icon={I.flip} label="Flip" onClick={flip} />
            <Tool icon={I.flag} label="Resign" disabled={over || view.history.length === 0} onClick={() => setConfirmResign(true)} />
            <Tool icon={I.sliders} label="Settings" active={showLook} onClick={() => setShowLook(true)} />
          </div>

          {/* The one flexible box: game setup before the first move, else the moves. */}
          <div className="qfp-chess__box">
            {view.opponent === 'agent' && !view.seat?.active && !over && (
              <div className="qfp-chess__agent">
                <span>
                  {view.seat?.secondsAgo != null
                    ? `${opponentName(view)} left the board.`
                    : `${opponentName(view)} isn't at the board yet.`}
                </span>
                <button
                  type="button"
                  className="qfp-chess__btn is-primary is-small"
                  disabled={launching}
                  onClick={() => {
                    setLaunching(true)
                    setError(null)
                    launchAgent(ctx, view.opponentProfile?.provider, view.opponentProfile?.model)
                      .catch((e) => setError(`Could not start an agent: ${errorText(e)}`))
                      .finally(() => setLaunching(false))
                  }}
                >
                  {launching
                    ? 'Starting…'
                    : `Start ${PROVIDER_NAMES[view.opponentProfile?.provider ?? ''] ?? 'an agent'}`}
                </button>
              </div>
            )}
            {view.history.length === 0 && !over ? (
              <div className="qfp-chess__setupbox">
                <span className="qfp-chess__label">Game setup</span>
                {setup}
                {setupChanged ? (
                  <button type="button" className="qfp-chess__btn is-primary" onClick={newGame}>
                    Start this game
                  </button>
                ) : (
                  <p className="qfp-chess__hint">
                    {view.player === 'white'
                      ? 'Ready — make your first move.'
                      : `You play Black — ${opponentName(view)} opens.`}
                  </p>
                )}
              </div>
            ) : (
              <div className="qfp-chess__moves" ref={movesRef} aria-label="Moves">
                <ol>
                  {rows.map(([n, w, b], i) => {
                    const offset = startsWithBlack(view) ? 1 : 0
                    const wPly = i * 2 + 1 - offset
                    const bPly = i * 2 + 2 - offset
                    const at = review?.ply ?? view.history.length
                    const cell = (san: string | undefined, ply: number) =>
                      san && san !== '…' ? (
                        <button
                          type="button"
                          className={`qfp-chess__mv${at === ply ? ' is-at' : ''}`}
                          onClick={() => goTo(ply >= view.history.length ? null : ply)}
                        >
                          {san}
                        </button>
                      ) : (
                        <span>{san ?? ''}</span>
                      )
                    return (
                      <li key={n}>
                        <span className="qfp-chess__num">{n}</span>
                        {cell(w, wPly)}
                        {cell(b, bPly)}
                      </li>
                    )
                  })}
                </ol>
              </div>
            )}
          </div>

          {view.history.length > 0 && (
            <div className="qfp-chess__nav" role="group" aria-label="Review moves (← → keys)">
              <button type="button" title="First position (Home)" disabled={(review?.ply ?? view.history.length) === 0} onClick={() => goTo(0)}>
                <Glyph d={I.first} />
              </button>
              <button
                type="button"
                title="Previous move (←)"
                disabled={(review?.ply ?? view.history.length) === 0}
                onClick={() => goTo(Math.max(0, (review?.ply ?? view.history.length) - 1))}
              >
                <Glyph d={I.prev} />
              </button>
              <button type="button" title="Next move (→)" disabled={!review} onClick={() => review && goTo(review.ply + 1)}>
                <Glyph d={I.next} />
              </button>
              <button type="button" title="Back to the game (End)" disabled={!review} onClick={() => goTo(null)}>
                <Glyph d={I.last} />
              </button>
            </div>
          )}

          {/* After the game: the board stays as it ended (review it), the next game starts on request. */}
          {over && (
            <div className="qfp-chess__next">
              {setup}
              <button type="button" className="qfp-chess__btn is-primary" onClick={newGame}>
                <Glyph d={I.plus} /> New game
              </button>
            </div>
          )}

          {error && <p className="qfp-chess__error">{error}</p>}
        </aside>
      </div>

      {showOpps && (
        <OpponentDialog
          ctx={ctx}
          current={opponentPick === 'agent' ? (opps?.selected ?? '') : 'bot'}
          botAvatar={PIECE_URLS.bK}
          onClose={() => setShowOpps(false)}
          onPick={(choice) => {
            setShowOpps(false)
            const kind = choice === 'bot' ? 'bot' : 'agent'
            setOpponentPick(kind)
            void ctx.settings.set('opponent', kind)
            if (kind === 'agent') {
              void ctx.sidecar
                .request<OpponentsList>('selectOpponent', { id: choice })
                .then(setOpps)
                .catch((e) => setError(errorText(e)))
            }
          }}
        />
      )}

      {showLook && (
        <div className="qfp-chess__scrim" onPointerDown={(e) => e.target === e.currentTarget && setShowLook(false)}>
          <div className="qfp-chess__settings" role="dialog" aria-label="Chess settings" onKeyDown={(e) => e.key === 'Escape' && setShowLook(false)}>
            <div className="qfp-chess__settingshead">
              <strong>Settings</strong>
              <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={() => setShowLook(false)} autoFocus>
                Done
              </button>
            </div>

            {view.opponent === 'bot' && (
              <div className="qfp-chess__group">
                <span className="qfp-chess__label">Bot level · {LEVEL_NAMES[view.level - 1]}</span>
                <Segmented
                  label="Bot level"
                  value={String(view.level)}
                  options={LEVEL_NAMES.map((n, i) => ({ value: String(i + 1), label: String(i + 1), title: n }))}
                  onChange={(v) => {
                    void ctx.settings.set('level', Number(v))
                    void run(ctx.sidecar.request<GameView>('setLevel', { level: Number(v) }))
                  }}
                />
              </div>
            )}

            <div className="qfp-chess__toggles">
              {[
                { label: 'Sounds', on: sound, set: (v: boolean) => { setSound(v); void ctx.settings.set('sounds', v); if (v) playSound('move', 0.7) } },
                { label: 'Show legal moves', on: showLegal, set: (v: boolean) => { setShowLegal(v); void ctx.settings.set('showLegalMoves', v) } },
                { label: 'Coordinates', on: showCoords, set: (v: boolean) => { setShowCoords(v); void ctx.settings.set('showCoordinates', v) } },
              ].map((t) => (
                <button key={t.label} type="button" role="switch" aria-checked={t.on} className={`qfp-chess__toggle${t.on ? ' is-on' : ''}`} onClick={() => t.set(!t.on)}>
                  <span>{t.label}</span>
                  <i aria-hidden="true" />
                </button>
              ))}
            </div>

            <span className="qfp-chess__label">Pieces</span>
            <div className="qfp-chess__swatches">
              {PIECE_SETS.map((ps) => {
                const on = pieceSet(setId).id === ps.id
                return (
                  <button
                    key={ps.id}
                    type="button"
                    title={ps.label}
                    aria-pressed={on}
                    className={`qfp-chess__swatch${on ? ' is-on' : ''}`}
                    onClick={() => {
                      setSetId(ps.id)
                      void ctx.settings.set('pieceSet', ps.id)
                    }}
                  >
                    <span className="qfp-chess__pair">
                      <img src={ps.urls.wN} alt="" />
                      <img src={ps.urls.bN} alt="" />
                    </span>
                    <small>{ps.label}</small>
                  </button>
                )
              })}
            </div>
            <span className="qfp-chess__label">Board</span>
            <div className="qfp-chess__swatches">
              {BOARD_THEMES.map((b) => {
                const on = board === b.id
                return (
                  <button
                    key={b.id}
                    type="button"
                    title={b.label}
                    aria-pressed={on}
                    className={`qfp-chess__swatch qfp-chess--board-${b.id}${on ? ' is-on' : ''}`}
                    onClick={() => {
                      setBoard(b.id)
                      void ctx.settings.set('boardTheme', b.id)
                    }}
                  >
                    <span className="qfp-chess__mini">
                      <i className="l" />
                      <i className="d" />
                      <i className="d" />
                      <i className="l" />
                    </span>
                    <small>{b.label}</small>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmResign}
        title="Resign this game?"
        message="The bot wins. You can still take back moves afterwards, or start a new game."
        confirmLabel="Resign"
        danger
        onConfirm={() => {
          setConfirmResign(false)
          void run(ctx.sidecar.request<GameView>('resign'))
        }}
        onCancel={() => setConfirmResign(false)}
      />
    </div>
  )
}

/** "claude-code" → "Claude Code", "codex" → "Codex"; unknown → "agent". */
function providerLabel(id: string | null): string {
  if (!id) return 'agent'
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** A game started from a FEN with Black to move puts a "…" in front of Black's first move. */
function startsWithBlack(v: GameView): boolean {
  const turnLetter = v.fen.split(' ')[1]
  return (turnLetter === 'b') === (v.history.length % 2 === 0)
}
