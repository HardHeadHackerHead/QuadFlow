/**
 * Layout harness: renders the real Chess tile with a fake plugin context and a canned game, so
 * every game state can be screenshotted at every tile size (shoot.mjs). `?state=<name>` picks the
 * state, `&then=<action>` clicks something after the first render (settings, opponents, review).
 */
import { createRoot } from 'react-dom/client'
import { ChessTile } from '../../src/ChessTile'
import '../../src/style.css'
import type { GameView } from '../../src/model'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'

function board(placement: string) {
  const out: { square: string; piece: string }[] = []
  placement.split('/').forEach((row, r) => {
    let f = 0
    for (const ch of row) {
      if (/\d/.test(ch)) {
        f += Number(ch)
        continue
      }
      const color = ch === ch.toUpperCase() ? 'w' : 'b'
      out.push({ square: `${'abcdefgh'[f]}${8 - r}`, piece: color + ch.toUpperCase() })
      f++
    }
  })
  return out
}

const MID = 'r1b2rk1/pp2qppp/2n1pn2/3p4/2PP4/2NBPN2/PP1Q1PPP/R3K2R'
const LONG = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 Nbd2 Bb7 Bc2 Re8 Nf1 Bf8 Ng3 g6 a4 c5 d5 c4 Bg5 h6 Be3 Nc5 Qd2 h5 Bg5 Be7'.split(' ')
const history = (n: number) => LONG.slice(0, n).map((san) => ({ san, uci: 'e2e4' }))

const legal = [
  { from: 'e2', to: 'e4', uci: 'e2e4', promotion: null },
  { from: 'g1', to: 'f3', uci: 'g1f3', promotion: null },
]

function base(over: Partial<GameView> = {}): GameView {
  return {
    fen: `${START} w KQkq - 0 1`,
    turn: 'white',
    player: 'white',
    level: 3,
    board: board(START),
    legal,
    history: [],
    lastMove: null,
    check: null,
    status: 'playing',
    winner: null,
    thinking: false,
    captured: { white: [], black: [] },
    material: 0,
    canUndo: false,
    opponent: 'bot',
    agentName: null,
    agentProvider: null,
    chat: [],
    ...over,
  }
}

const fox = {
  id: 'op1',
  name: 'Captain Bishop',
  provider: 'claude-code',
  persona: 'pirate',
  personaLabel: 'Pirate captain',
  personaText: '',
  talk: 'chatty',
  model: 'claude-opus-5-5',
  avatar: 'captain',
  level: 3,
  record: { wins: 3, losses: 2, draws: 1 },
  games: 6,
  notes: ['Loves early queen sorties', 'Resigns when down a rook'],
  form: ['loss', 'win', 'draw', 'win', 'loss', 'win'] as ('win' | 'loss' | 'draw')[],
  streak: { kind: 'win' as const, n: 1 },
  lastPlayed: 100,
  createdAt: 1,
}

type Opp = typeof fox
const rival = (id: string, name: string, provider: string, model: string, avatar: string, personaLabel: string, level: number, w: number, l: number, d: number, form: Opp['form'], streak: Opp['streak']): Opp => ({
  ...fox, id, name, provider, model, avatar, personaLabel, level, record: { wins: w, losses: l, draws: d }, games: w + l + d, notes: [], form, streak, lastPlayed: w + l + d ? 50 : null,
})

const chat = [
  { from: 'agent' as const, text: 'Ahoy! Ready to walk the plank?', ply: 0 },
  { from: 'you' as const, text: 'bring it', ply: 1 },
  { from: 'agent' as const, text: "Yer knight be lookin' lonely on c3, matey.", ply: 6 },
  { from: 'you' as const, text: 'shut up', ply: 9 },
  { from: 'agent' as const, text: 'Aye aye. Silent as the deep.', ply: 9 },
]

const mid = {
  fen: `${MID} w KQ - 4 12`,
  board: board(MID),
  history: history(22),
  lastMove: { from: 'd8', to: 'e7' },
  captured: { white: ['wP', 'wB'], black: ['bP', 'bN'] },
  canUndo: true,
}

const STATES: Record<string, GameView> = {
  fresh: base(),
  'fresh-black': base({ player: 'black', turn: 'white' }),
  mid: base({ ...mid, check: 'e1', captured: { white: ['wP', 'wP', 'wB', 'wN'], black: ['bQ', 'bP', 'bP', 'bR', 'bN', 'bB', 'bP'] }, material: 9 }),
  thinking: base({ ...mid, turn: 'black', thinking: true, legal: [] }),
  won: base({ ...mid, status: 'checkmate', winner: 'white', legal: [] }),
  resigned: base({ ...mid, status: 'resigned', winner: 'black', legal: [] }),
  draw: base({ ...mid, status: 'threefold', legal: [] }),
  'agent-waiting': base({ opponent: 'agent', agentName: fox.name, agentProvider: 'claude-code', opponentProfile: fox, seat: { active: false, secondsAgo: null, provider: null } }),
  'agent-mid': base({ ...mid, history: history(40), opponent: 'agent', agentName: fox.name, agentProvider: 'claude-code', opponentProfile: fox, chat, seat: { active: true, secondsAgo: 3, provider: 'claude-code' } }),
  'agent-thinking': base({ ...mid, turn: 'black', legal: [], opponent: 'agent', agentName: fox.name, agentProvider: 'claude-code', opponentProfile: fox, chat, seat: { active: true, secondsAgo: 3, provider: 'claude-code' } }),
  'agent-left': base({ ...mid, turn: 'black', legal: [], opponent: 'agent', agentName: fox.name, agentProvider: 'claude-code', opponentProfile: fox, chat: chat.slice(0, 2), seat: { active: false, secondsAgo: 400, provider: 'claude-code' } }),
  'agent-over': base({ ...mid, history: history(40), status: 'checkmate', winner: 'black', legal: [], opponent: 'agent', agentName: fox.name, agentProvider: 'claude-code', opponentProfile: fox, chat, seat: { active: true, secondsAgo: 3, provider: 'claude-code' } }),
}

const params = new URLSearchParams(location.search)
const view = STATES[params.get('state') ?? 'mid'] ?? STATES.mid
const settings: Record<string, unknown> = {
  opponent: view.opponent,
  boardTheme: params.get('board') ?? 'wood',
  pieceSet: params.get('pieces') ?? 'original',
  sounds: false,
}

const opponents = {
  opponents: [
    fox,
    rival('p1', 'Sir Reginald Pawnsworth', 'claude-code', 'claude-haiku-5-5', 'pawnsworth', 'Friendly rival', 1, 5, 0, 0, ['win', 'win', 'win', 'win', 'win'], { kind: 'win', n: 5 }),
    rival('p2', 'Byte', 'codex', 'o4-mini', 'byte', 'Custom', 2, 2, 1, 1, ['win', 'draw', 'loss', 'win'], { kind: 'win', n: 1 }),
    rival('p3', 'Vex', 'codex', 'gpt-5.3-codex', 'vex', 'Trash talker', 4, 0, 4, 0, ['loss', 'loss', 'loss', 'loss'], { kind: 'loss', n: 4 }),
    rival('p4', 'Professor Hoot', 'codex', 'o3', 'owl', 'Coach', 4, 0, 0, 0, [], null),
    rival('p5', 'The Oracle', 'claude-code', 'claude-opus-5-5', 'oracle', 'Grandmaster', 5, 0, 0, 0, [], null),
  ],
  selected: 'op1',
  personas: [
    { id: 'friendly', label: 'Friendly rival', description: 'A friendly club player.' },
    { id: 'coach', label: 'Coach', description: 'A patient chess coach.' },
    { id: 'trash', label: 'Trash talker', description: 'Playful banter.' },
    { id: 'grandmaster', label: 'Grandmaster', description: 'Calm and terse.' },
    { id: 'pirate', label: 'Pirate captain', description: 'Talks like a pirate.' },
    { id: 'custom', label: 'Custom', description: '' },
  ],
}

const ctx = {
  sidecar: {
    request: async (method: string, p?: { ply?: number }) => {
      if (method === 'opponents' || method === 'selectOpponent') return opponents
      if (method === 'peek') return { ply: p?.ply ?? 0, board: view.board, lastMove: view.lastMove, san: 'Nf3', check: null }
      return view
    },
    onNotification: () => () => undefined,
    onStatus: () => () => undefined,
    status: async () => ({ state: 'running' }),
    restart: async () => undefined,
  },
  settings: {
    get: (k: string) => settings[k],
    set: async (k: string, v: unknown) => {
      settings[k] = v
    },
    onDidChange: () => () => undefined,
  },
  agents: {
    providers: async () => [],
    launch: async () => undefined,
    models: async () => [
      { id: 'claude-opus-5-5', label: 'Opus 5.5', isDefault: true, deprecated: false },
      { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', isDefault: false, deprecated: false },
    ],
  },
  ui: { openTile: async () => '' },
  notifications: { toast: () => undefined },
}

document.documentElement.dataset.ready = '0'
// The tile's size: a fixed box in a big window (browsers have a minimum window width).
const rootEl = document.getElementById('root')!
rootEl.style.width = `${params.get('w') ?? 1000}px`
rootEl.style.height = `${params.get('h') ?? 640}px`
createRoot(document.getElementById('root')!).render(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  <ChessTile ctx={ctx as any} instance={{ id: 'x', title: 'Chess', state: null } as any} setState={() => undefined} {...({} as any)} />,
)

// After the first render: optional interaction, then signal ready for the screenshot.
setTimeout(() => {
  const then = params.get('then')
  const click = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().includes(label))?.click()
  if (then === 'settings') click('Settings')
  if (then === 'opponents') click('Change')
  if (then === 'edit') {
    click('Change')
    setTimeout(() => click('Edit'), 150)
  }
  if (then === 'review') {
    document.querySelector<HTMLElement>('.qfp-chess')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  }
  setTimeout(() => (document.documentElement.dataset.ready = '1'), 500)
}, 300)
