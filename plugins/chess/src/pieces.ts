/**
 * Piece sets by noble-wolf. "Original" lives in assets/pieces/, every other set in
 * assets/sets/<id>/ with the same 12 file names (wK.svg … bP.svg; PNG or WebP also work). A set appears in the picker
 * once all 12 files are there. Vite inlines them as data URLs (vite.config.ts raises the limit).
 */
const files = import.meta.glob<string>('../assets/{pieces,sets}/**/*.{svg,png,webp}', { eager: true, query: '?url', import: 'default' })

export const PIECE_CODES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']

const LABELS: Record<string, string> = { original: 'Original', flow: 'QuadFlow', prism: 'Prism', classic: 'Classic', portraits: 'Portraits' }

export interface PieceSet {
  id: string
  label: string
  urls: Record<string, string>
}

function collect(): PieceSet[] {
  const bySet = new Map<string, Record<string, string>>()
  for (const [path, url] of Object.entries(files)) {
    const m = path.match(/assets\/(?:pieces|sets\/([^/]+))\/([wb][KQRBNP])\.(?:svg|png|webp)$/)
    if (!m) continue
    const id = m[1] ?? 'original'
    const set = bySet.get(id) ?? {}
    set[m[2]] = url
    bySet.set(id, set)
  }
  const sets = [...bySet.entries()]
    .filter(([, urls]) => PIECE_CODES.every((c) => urls[c]))
    .map(([id, urls]) => ({ id, label: LABELS[id] ?? id[0].toUpperCase() + id.slice(1), urls }))
  const order = Object.keys(LABELS)
  return sets.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))
}

export const PIECE_SETS: PieceSet[] = collect()

export function pieceSet(id: string | undefined): PieceSet {
  return PIECE_SETS.find((s) => s.id === id) ?? PIECE_SETS[0]
}

/** Board color themes: light square, dark square. "quadflow" follows the app theme in CSS. */
export const BOARD_THEMES = [
  { id: 'wood', label: 'Wood' },
  { id: 'green', label: 'Tournament' },
  { id: 'blue', label: 'Ice' },
  { id: 'slate', label: 'Slate' },
  { id: 'purple', label: 'Amethyst' },
  { id: 'quadflow', label: 'QuadFlow' },
] as const

/** Opponent pictures by noble-wolf: assets/avatars/<provider>.svg, `agent.svg` for any other agent. */
const avatarFiles = import.meta.glob<string>('../assets/avatars/*.{svg,png,webp}', { eager: true, query: '?url', import: 'default' })
const AVATARS: Record<string, string> = {}
for (const [path, url] of Object.entries(avatarFiles)) {
  const m = path.match(/avatars\/([^/]+)\.(?:svg|png|webp)$/)
  if (m) AVATARS[m[1]] = url
}

export function avatarFor(provider: string | null | undefined): string | undefined {
  return (provider && AVATARS[provider]) || AVATARS.agent
}

/** Character pictures for agent opponents: assets/avatars/opponents/<id>.svg (drawn by Codex). */
const characterFiles = import.meta.glob<string>('../assets/avatars/opponents/*.{svg,png,webp}', { eager: true, query: '?url', import: 'default' })
export const CHARACTER_AVATARS: Record<string, string> = {}
for (const [path, url] of Object.entries(characterFiles)) {
  const m = path.match(/opponents\/([^/]+)\.(?:svg|png|webp)$/)
  if (m) CHARACTER_AVATARS[m[1]] = url
}

/** An opponent's picture: its own character picture, else the picture of the agent that plays it. */
export function opponentAvatar(o: { avatar?: string; provider?: string | null } | null | undefined, provider?: string | null): string | undefined {
  return (o?.avatar && CHARACTER_AVATARS[o.avatar]) || avatarFor(o?.provider && o.provider !== 'any' ? o.provider : provider)
}
