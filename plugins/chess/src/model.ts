/** The game as the sidecar sends it (`Game::view` in sidecar/src/game.rs), plus pure helpers. */

export type Side = 'white' | 'black'
export type Status = 'playing' | 'checkmate' | 'stalemate' | 'insufficient' | 'threefold' | 'fifty' | 'resigned'

export interface LegalMove {
  from: string
  to: string
  uci: string
  promotion: string | null
}

export interface GameView {
  fen: string
  turn: Side
  player: Side
  level: number
  board: { square: string; piece: string }[]
  legal: LegalMove[]
  history: { san: string; uci: string }[]
  lastMove: { from: string; to: string } | null
  check: string | null
  status: Status
  winner: Side | null
  thinking: boolean
  captured: { white: string[]; black: string[] }
  /** White's material minus Black's, in pawns. */
  material: number
  canUndo: boolean
  opponent: 'bot' | 'agent'
  /** The agent playing, once it joined (`quadflow chess join`). */
  agentName: string | null
  /** Its CLI (`claude-code`, `codex`, …), for its picture. */
  agentProvider: string | null
  /** The latest chat lines with an agent opponent, oldest first. */
  chat: ChatLine[]
  /** Agent games: the saved opponent being played. */
  opponentProfile?: OpponentSummary
  /** Agent games: is an agent session at the board (heard from in the last 90 s)? */
  seat?: { active: boolean; secondsAgo: number | null; provider: string | null }
}

export interface OpponentSummary {
  id: string
  name: string
  /** any | claude-code | codex */
  provider: string
  persona: string
  personaLabel: string
  personaText: string
  /** silent | sometimes | chatty */
  talk: string
  /** Model id the tile launches the agent with; '' = the provider's default. */
  model: string
  /** Character picture id (assets/avatars/opponents); '' = the provider's picture. */
  avatar: string
  level: number
  /** From the person's side. */
  record: { wins: number; losses: number; draws: number }
  games: number
  notes: string[]
  /** The person's last results against it, oldest first. */
  form: Result[]
  /** The current streak, from the person's side. */
  streak: { kind: Result; n: number } | null
  /** Unix seconds of the last finished game. */
  lastPlayed: number | null
  createdAt: number
}

export type Result = 'win' | 'loss' | 'draw'


export interface OpponentsList {
  opponents: OpponentSummary[]
  selected: string | null
  personas: { id: string; label: string; description: string }[]
}

export const TALK_LABELS: Record<string, string> = { silent: 'Silent', sometimes: 'Now and then', chatty: 'Chatty' }
export const AGENT_LEVELS = ['Beginner', 'Casual', 'Club', 'Strong', 'Full strength']

/** "You 3–1–2" (wins–losses–draws from the person's side); empty before the first game. */
export function recordText(r: { wins: number; losses: number; draws: number }): string {
  return r.wins + r.losses + r.draws === 0 ? '' : `You ${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ''}`
}

export interface ChatLine {
  from: 'agent' | 'you'
  text: string
  /** Moves played when it was said. */
  ply: number
}

/** What to call the opponent. */
export function opponentName(v: Pick<GameView, 'opponent' | 'agentName'>): string {
  return v.opponent === 'agent' ? (v.agentName ?? 'Agent') : 'Bot'
}

export const FILES = 'abcdefgh'

/** Board coordinates (col 0..7 left→right, row 0..7 top→bottom) of a square for a viewer. */
export function squareToCell(square: string, bottom: Side): { col: number; row: number } {
  const file = FILES.indexOf(square[0])
  const rank = Number(square[1]) - 1
  return bottom === 'white' ? { col: file, row: 7 - rank } : { col: 7 - file, row: rank }
}

export function cellToSquare(col: number, row: number, bottom: Side): string {
  const file = bottom === 'white' ? col : 7 - col
  const rank = bottom === 'white' ? 7 - row : row
  return `${FILES[file]}${rank + 1}`
}

export function isLightSquare(square: string): boolean {
  const file = FILES.indexOf(square[0])
  const rank = Number(square[1]) - 1
  return (file + rank) % 2 === 1
}

/** Moves from `from`, grouped by destination (a promotion has four moves to one square). */
export function targetsFrom(legal: LegalMove[], from: string): Map<string, LegalMove[]> {
  const out = new Map<string, LegalMove[]>()
  for (const m of legal) {
    if (m.from !== from) continue
    const list = out.get(m.to) ?? []
    list.push(m)
    out.set(m.to, list)
  }
  return out
}

export function sideOf(piece: string): Side {
  return piece[0] === 'w' ? 'white' : 'black'
}

const PIECE_NAMES: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' }

export function pieceName(piece: string): string {
  return `${sideOf(piece)} ${PIECE_NAMES[piece[1]] ?? piece[1]}`
}

/** One line saying where the game stands, from the player's point of view. */
export function statusText(v: GameView): { title: string; detail?: string; tone: 'neutral' | 'good' | 'bad' } {
  const you = v.player
  switch (v.status) {
    case 'checkmate':
      return v.winner === you
        ? { title: 'Checkmate — you win!', tone: 'good' }
        : { title: `Checkmate — ${v.opponent === 'agent' ? opponentName(v) : 'the bot'} wins`, tone: 'bad' }
    case 'resigned':
      return v.winner === you
        ? { title: `${opponentName(v)} resigned — you win!`, tone: 'good' }
        : { title: 'You resigned', tone: 'bad' }
    case 'stalemate':
      return { title: 'Draw', detail: 'Stalemate', tone: 'neutral' }
    case 'insufficient':
      return { title: 'Draw', detail: 'Not enough material to mate', tone: 'neutral' }
    case 'threefold':
      return { title: 'Draw', detail: 'Threefold repetition', tone: 'neutral' }
    case 'fifty':
      return { title: 'Draw', detail: 'Fifty-move rule', tone: 'neutral' }
    default:
      if (v.turn !== you && v.opponent === 'agent')
        return v.agentName
          ? { title: `${v.agentName} is thinking…`, tone: 'neutral' }
          : { title: 'Waiting for an agent', detail: 'Start one below, or tell any agent to run `quadflow chess`', tone: 'neutral' }
      if (v.turn !== you) return { title: v.thinking ? 'Bot is thinking…' : 'Bot to move', tone: 'neutral' }
      return { title: v.check ? 'Check! Your move' : 'Your move', tone: 'neutral' }
  }
}

/** Pair the move list into numbered rows: [[1, 'e4', 'e5'], [2, 'Nf3', undefined]]. */
export function moveRows(history: { san: string }[], blackFirst = false): [number, string | undefined, string | undefined][] {
  const sans = history.map((h) => h.san)
  if (blackFirst) sans.unshift('…')
  const rows: [number, string | undefined, string | undefined][] = []
  for (let i = 0; i < sans.length; i += 2) rows.push([i / 2 + 1, sans[i], sans[i + 1]])
  return rows
}

/**
 * Stable ids for pieces across positions, so a moved piece animates instead of popping:
 * a piece that stayed keeps its id, then the moved pieces are matched to vanished pieces
 * of the same kind (a promoted pawn matches the pawn that left its square).
 */
export function assignIds(
  prev: Map<string, { id: string; piece: string }>,
  board: { square: string; piece: string }[],
  lastMove: { from: string; to: string } | null,
  nextId: () => string,
): Map<string, { id: string; piece: string }> {
  const out = new Map<string, { id: string; piece: string }>()
  const used = new Set<string>()
  const pending: { square: string; piece: string }[] = []
  for (const p of board) {
    const old = prev.get(p.square)
    if (old && old.piece === p.piece && !(lastMove && lastMove.to === p.square)) {
      out.set(p.square, old)
      used.add(old.id)
    } else pending.push(p)
  }
  const vanished = [...prev.entries()].filter(([, v]) => !used.has(v.id))
  for (const p of pending) {
    let idx = -1
    if (lastMove && p.square === lastMove.to) {
      idx = vanished.findIndex(([sq, v]) => sq === lastMove.from && (v.piece === p.piece || v.piece[1] === 'P'))
    }
    if (idx < 0) idx = vanished.findIndex(([, v]) => v.piece === p.piece)
    if (idx >= 0) {
      const [, v] = vanished.splice(idx, 1)[0]
      out.set(p.square, { id: v.id, piece: p.piece })
    } else out.set(p.square, { id: nextId(), piece: p.piece })
  }
  return out
}

export type SoundCue = 'move' | 'capture' | 'castle' | 'check' | 'promote' | 'illegal' | 'start' | 'win' | 'lose' | 'draw' | 'message'

/** The sounds a move makes, from its SAN (Nxe5+, O-O, exd8=Q#): its own sound, then a check accent. */
export function moveCues(san: string): SoundCue[] {
  const base: SoundCue = san.startsWith('O-O') ? 'castle' : san.includes('=') ? 'promote' : san.includes('x') ? 'capture' : 'move'
  return san.includes('+') ? [base, 'check'] : [base]
}

/** Where review goes for a key: a ply number, `null` for "back to the live game", or undefined (not ours). */
export function reviewKey(key: string, current: number | null, plies: number): number | null | undefined {
  const at = current ?? plies
  let next: number
  switch (key) {
    case 'ArrowLeft':
      next = Math.max(0, at - 1)
      break
    case 'ArrowRight':
      next = at + 1
      break
    case 'Home':
    case 'ArrowUp':
      next = 0
      break
    case 'End':
    case 'ArrowDown':
      return null
    default:
      return undefined
  }
  return next >= plies ? null : next
}
