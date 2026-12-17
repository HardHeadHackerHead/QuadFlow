/**
 * Agent Chat appearance settings (`contributes.settings` in the manifest) → CSS custom properties
 * and data attributes on the chat root. Pure and DOM-free (unit-tested in `test/settings.test.ts`).
 *
 * Palettes work by overriding the host's `--qf-*` tokens on the chat root (`r g b` triplets), so
 * every stylesheet of the plugin (rows, cards, composer, status bar) follows without changes.
 * `auto` leaves the host tokens alone.
 */

export type ThemeId = 'auto' | 'studio' | 'midnight' | 'paper' | 'contrast'
export type AccentId = 'auto' | 'blue' | 'violet' | 'teal' | 'green' | 'amber' | 'rose' | 'custom'
export type FontId = 'inter' | 'system' | 'humanist' | 'serif' | 'host' | 'custom'
export type MonoId = 'modern' | 'cascadia' | 'host' | 'system' | 'custom'
export type CodeThemeId = 'github' | 'vivid' | 'quiet' | 'terminal'

export interface ChatSettings {
  theme: ThemeId
  accent: AccentId
  accentCustom: string
  fontFamily: FontId
  fontFamilyCustom: string
  monoFamily: MonoId
  monoFamilyCustom: string
  fontSize: number
  codeFontSize: number
  lineHeight: number
  density: 'compact' | 'comfortable' | 'spacious'
  contentWidth: 'full' | 'readable' | 'narrow'
  imageSize: 'small' | 'medium' | 'large' | 'fit'
  userStyle: 'bubble' | 'plain'
  thinking: 'expanded' | 'collapsed' | 'hidden'
  timestamps: 'hover' | 'always' | 'never'
  toolCalls: 'grouped' | 'expanded' | 'compact'
  codeTheme: CodeThemeId
  syntaxHighlight: boolean
  /** Pinned pages shown at once over the chat (picture-in-picture). */
  pipCount: '1' | '2' | '3'
}

export const DEFAULT_SETTINGS: ChatSettings = {
  theme: 'studio',
  accent: 'auto',
  accentCustom: '#7c6cf2',
  fontFamily: 'inter',
  fontFamilyCustom: '',
  monoFamily: 'modern',
  monoFamilyCustom: '',
  fontSize: 13.5,
  codeFontSize: 12,
  lineHeight: 1.6,
  density: 'comfortable',
  contentWidth: 'readable',
  imageSize: 'medium',
  userStyle: 'bubble',
  thinking: 'collapsed',
  timestamps: 'hover',
  toolCalls: 'grouped',
  codeTheme: 'github',
  syntaxHighlight: true,
  pipCount: '1',
}

const ENUMS: { [K in keyof ChatSettings]?: readonly string[] } = {
  theme: ['auto', 'studio', 'midnight', 'paper', 'contrast'],
  accent: ['auto', 'blue', 'violet', 'teal', 'green', 'amber', 'rose', 'custom'],
  fontFamily: ['inter', 'system', 'humanist', 'serif', 'host', 'custom'],
  monoFamily: ['modern', 'cascadia', 'host', 'system', 'custom'],
  density: ['compact', 'comfortable', 'spacious'],
  contentWidth: ['full', 'readable', 'narrow'],
  imageSize: ['small', 'medium', 'large', 'fit'],
  userStyle: ['bubble', 'plain'],
  thinking: ['expanded', 'collapsed', 'hidden'],
  timestamps: ['hover', 'always', 'never'],
  toolCalls: ['grouped', 'expanded', 'compact'],
  codeTheme: ['github', 'vivid', 'quiet', 'terminal'],
  pipCount: ['1', '2', '3'],
}
const RANGES: { [K in keyof ChatSettings]?: [number, number] } = {
  fontSize: [10, 22],
  codeFontSize: [9, 20],
  lineHeight: [1.1, 2.2],
}

/** Any stored values → complete, valid settings (unknown / invalid values fall back to defaults). */
export function normalizeSettings(raw: Record<string, unknown> | null | undefined): ChatSettings {
  const out: ChatSettings = { ...DEFAULT_SETTINGS }
  if (!raw) return out
  const o = out as unknown as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ChatSettings)[]) {
    const v = raw[key]
    if (v === undefined || v === null) continue
    const def = DEFAULT_SETTINGS[key]
    const allowed = ENUMS[key]
    if (allowed) {
      if (typeof v === 'string' && allowed.includes(v)) o[key] = v
    } else if (typeof def === 'number') {
      const n = typeof v === 'number' ? v : Number(v)
      const r = RANGES[key]
      if (Number.isFinite(n)) o[key] = r ? Math.min(r[1], Math.max(r[0], n)) : n
    } else if (typeof def === 'boolean') {
      if (typeof v === 'boolean') o[key] = v
    } else if (typeof v === 'string') o[key] = v
  }
  return out
}

/** `r g b` triplets for the host tokens a palette overrides. */
interface Palette {
  'qf-bg': string
  'qf-bg-elevated': string
  'qf-surface': string
  'qf-border': string
  'qf-border-strong': string
  'qf-text': string
  'qf-text-muted': string
  /** The palette's own accent (used when `accent` is `auto`); none = the host's. */
  accent?: string
}

const PALETTES: Record<Exclude<ThemeId, 'auto'>, { dark: Palette; light: Palette }> = {
  // Neutral graphite / porcelain: calm, low-chroma greys that let code and diffs carry the color.
  studio: {
    dark: {
      'qf-bg': '23 23 26',
      'qf-bg-elevated': '33 33 37',
      'qf-surface': '30 30 34',
      'qf-border': '50 50 56',
      'qf-border-strong': '72 72 80',
      'qf-text': '233 233 236',
      'qf-text-muted': '148 148 158',
    },
    light: {
      'qf-bg': '252 252 251',
      'qf-bg-elevated': '255 255 255',
      'qf-surface': '244 244 242',
      'qf-border': '228 228 224',
      'qf-border-strong': '206 206 200',
      'qf-text': '30 30 34',
      'qf-text-muted': '108 108 116',
    },
  },
  // Deep navy, soft periwinkle accent.
  midnight: {
    dark: {
      'qf-bg': '14 18 29',
      'qf-bg-elevated': '24 30 46',
      'qf-surface': '21 27 42',
      'qf-border': '38 47 69',
      'qf-border-strong': '58 70 98',
      'qf-text': '226 232 245',
      'qf-text-muted': '140 152 178',
      accent: '122 162 247',
    },
    light: {
      'qf-bg': '241 244 250',
      'qf-bg-elevated': '255 255 255',
      'qf-surface': '230 235 245',
      'qf-border': '208 216 232',
      'qf-border-strong': '176 188 212',
      'qf-text': '22 30 50',
      'qf-text-muted': '90 102 130',
      accent: '61 102 214',
    },
  },
  // Warm off-white, ink text, terracotta accent (a dark "sepia night" variant for dark mode).
  paper: {
    light: {
      'qf-bg': '250 247 240',
      'qf-bg-elevated': '255 253 248',
      'qf-surface': '242 237 226',
      'qf-border': '225 217 202',
      'qf-border-strong': '200 189 168',
      'qf-text': '42 37 31',
      'qf-text-muted': '118 108 94',
      accent: '184 92 44',
    },
    dark: {
      'qf-bg': '32 28 24',
      'qf-bg-elevated': '44 39 33',
      'qf-surface': '40 35 30',
      'qf-border': '64 56 47',
      'qf-border-strong': '92 81 68',
      'qf-text': '236 228 214',
      'qf-text-muted': '168 156 138',
      accent: '226 140 92',
    },
  },
  // Maximum legibility: pure black / white, strong borders, saturated accent.
  contrast: {
    dark: {
      'qf-bg': '0 0 0',
      'qf-bg-elevated': '18 18 18',
      'qf-surface': '14 14 14',
      'qf-border': '128 128 128',
      'qf-border-strong': '210 210 210',
      'qf-text': '255 255 255',
      'qf-text-muted': '214 214 214',
      accent: '255 210 0',
    },
    light: {
      'qf-bg': '255 255 255',
      'qf-bg-elevated': '255 255 255',
      'qf-surface': '242 242 242',
      'qf-border': '96 96 96',
      'qf-border-strong': '0 0 0',
      'qf-text': '0 0 0',
      'qf-text-muted': '48 48 48',
      accent: '0 72 204',
    },
  },
}

const ACCENTS: Record<Exclude<AccentId, 'auto' | 'custom'>, string> = {
  blue: '59 130 246',
  violet: '139 92 246',
  teal: '20 184 166',
  green: '34 197 94',
  amber: '245 158 11',
  rose: '244 63 94',
}

const FONTS: Record<Exclude<FontId, 'custom'>, string> = {
  inter: "Inter, 'Inter Variable', 'Segoe UI Variable Text', 'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif",
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  humanist: "'Segoe UI', 'Helvetica Neue', 'Noto Sans', Ubuntu, Cantarell, Arial, sans-serif",
  serif: "Charter, 'Bitstream Charter', 'Iowan Old Style', 'Palatino Linotype', Georgia, Cambria, serif",
  host: "var(--qf-font-sans, system-ui, sans-serif)",
}

const MONOS: Record<Exclude<MonoId, 'custom'>, string> = {
  modern: "'JetBrains Mono', 'Cascadia Code', 'SF Mono', 'Fira Code', Menlo, Consolas, 'Liberation Mono', monospace",
  cascadia: "'Cascadia Code', 'Cascadia Mono', Consolas, 'SF Mono', Menlo, monospace",
  host: "var(--qf-font-mono, ui-monospace, monospace)",
  system: "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
}

/** Code highlighting palettes: dark / light triplets for the `--ac-hl-*` variables. */
type Hl = Record<'kw' | 'lit' | 'str' | 'fn' | 'type' | 'attr' | 'tag' | 'com', string>
const CODE_THEMES: Record<Exclude<CodeThemeId, 'terminal'>, { dark: Hl; light: Hl }> = {
  github: {
    dark: { kw: '255 123 114', lit: '121 192 255', str: '165 214 255', fn: '210 168 255', type: '255 166 87', attr: '121 192 255', tag: '126 231 135', com: '139 148 158' },
    light: { kw: '207 34 46', lit: '5 80 174', str: '10 48 105', fn: '130 80 223', type: '149 56 0', attr: '5 80 174', tag: '17 99 41', com: '110 119 129' },
  },
  vivid: {
    dark: { kw: '198 120 221', lit: '209 154 102', str: '152 195 121', fn: '97 175 239', type: '229 192 123', attr: '209 154 102', tag: '224 108 117', com: '127 132 142' },
    light: { kw: '166 38 164', lit: '152 104 1', str: '80 161 79', fn: '64 120 242', type: '193 132 1', attr: '152 104 1', tag: '228 86 73', com: '160 161 167' },
  },
  quiet: {
    dark: { kw: '182 164 222', lit: '172 202 164', str: '206 194 156', fn: '154 184 222', type: '144 200 190', attr: '172 182 204', tag: '212 164 164', com: '118 124 136' },
    light: { kw: '118 78 160', lit: '58 118 70', str: '128 98 40', fn: '50 90 150', type: '30 118 108', attr: '80 90 122', tag: '150 70 70', com: '128 128 134' },
  },
}

/** `#rgb` / `#rrggbb` → `r g b`; null when not a hex color. */
export function hexToTriplet(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ')
}

/** A user-typed font-family list, made safe for a CSS custom property (no `;{}<>`, no `url(`). */
export function sanitizeFontFamily(s: string): string {
  return s
    .replace(/url\s*\(/gi, '')
    .replace(/[;{}<>\\]/g, '')
    .trim()
    .slice(0, 300)
}

/** Effective light/dark of the chat: fixed by nothing; follows the host's mode. */
export type Mode = 'dark' | 'light'

const DENSITY = {
  compact: { gap: '4px', pad: '8px', bubbleY: '5px', bubbleX: '10px' },
  comfortable: { gap: '10px', pad: '14px', bubbleY: '8px', bubbleX: '13px' },
  spacious: { gap: '16px', pad: '20px', bubbleY: '10px', bubbleX: '16px' },
} as const

const WIDTH = { full: '100%', readable: '780px', narrow: '640px' } as const

/** CSS custom properties for the chat root. */
export function settingsToCssVars(s: ChatSettings, mode: Mode): Record<string, string> {
  const v: Record<string, string> = {}
  if (s.theme !== 'auto') {
    const p = PALETTES[s.theme][mode]
    for (const [k, val] of Object.entries(p)) if (k !== 'accent') v[`--${k}`] = val
    if (p.accent) {
      v['--qf-primary'] = p.accent
      v['--qf-secondary'] = p.accent
    }
  }
  const accent = s.accent === 'auto' ? null : s.accent === 'custom' ? hexToTriplet(s.accentCustom) : ACCENTS[s.accent]
  if (accent) {
    v['--qf-primary'] = accent
    v['--qf-secondary'] = accent
  }
  const custom = (x: string) => sanitizeFontFamily(x)
  v['--ac-font'] = s.fontFamily === 'custom' ? custom(s.fontFamilyCustom) || FONTS.inter : FONTS[s.fontFamily]
  v['--ac-mono'] = s.monoFamily === 'custom' ? custom(s.monoFamilyCustom) || MONOS.modern : MONOS[s.monoFamily]
  // Code everywhere in the plugin reads the host's mono token.
  v['--qf-font-mono'] = v['--ac-mono']
  v['--ac-font-size'] = `${s.fontSize}px`
  v['--ac-code-size'] = `${s.codeFontSize}px`
  v['--ac-line-height'] = String(s.lineHeight)
  const d = DENSITY[s.density]
  v['--ac-gap'] = d.gap
  v['--ac-pad'] = d.pad
  v['--ac-bubble-py'] = d.bubbleY
  v['--ac-bubble-px'] = d.bubbleX
  v['--ac-max-width'] = WIDTH[s.contentWidth]
  const img = IMAGE_SIZES[s.imageSize]
  v['--ac-img-w'] = img.w
  v['--ac-img-h'] = img.h
  v['--ac-img-col'] = img.col
  v['--ac-img-cell'] = img.cell
  if (s.codeTheme !== 'terminal') {
    const hl = CODE_THEMES[s.codeTheme][mode]
    for (const [k, val] of Object.entries(hl)) v[`--ac-hl-${k}`] = val
  }
  return v
}

/** Largest box an image in the chat is scaled into (keeps its aspect ratio; click for full size). */
const IMAGE_SIZES: Record<ChatSettings['imageSize'], { w: string; h: string; col: string; cell: string }> = {
  small: { w: '280px', h: '220px', col: '150px', cell: '120px' },
  medium: { w: '520px', h: '400px', col: '220px', cell: '180px' },
  large: { w: '800px', h: '640px', col: '320px', cell: '260px' },
  fit: { w: '100%', h: '80vh', col: '280px', cell: '240px' },
}

/** `data-*` attributes on the chat root for the switches CSS handles. */
export function settingsToAttrs(s: ChatSettings): Record<string, string> {
  return {
    'data-ac-density': s.density,
    'data-ac-user': s.userStyle,
    'data-ac-thinking': s.thinking,
    'data-ac-time': s.timestamps,
    'data-ac-tools': s.toolCalls,
    'data-ac-hl': s.syntaxHighlight ? 'on' : 'off',
    'data-ac-width': s.contentWidth,
  }
}
