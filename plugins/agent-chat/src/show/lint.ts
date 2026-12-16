/**
 * Checks a page before it is shown (`quadflow show` prints the warnings, `--json` gives
 * `data.warnings`; nothing is blocked). Pure and DOM-free: a small forgiving HTML parser and
 * heuristics for what goes wrong in agent-written pages (unit-tested in `test/show-lint.test.ts`
 * and over the page test set in `test/pages/`).
 */

export interface LintWarning {
  code: string
  message: string
  hint: string
}

// ---- a forgiving HTML parser --------------------------------------------------------------------

export interface HNode {
  tag: string
  attrs: Record<string, string>
  children: HNode[]
  parent: HNode | null
  /** Text of a text node (`#text`), or the raw content of script / style / textarea / title. */
  text: string
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const RAW = new Set(['script', 'style', 'textarea', 'title'])
/** Start tags that end an open <p>. */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'])
const SIBLING_ENDS: Record<string, string[]> = { li: ['li'], option: ['option'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], dt: ['dt', 'dd'], dd: ['dt', 'dd'] }

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of s.matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const k = m[1].toLowerCase()
    if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

export function parseHtml(html: string): HNode {
  const root: HNode = { tag: '#root', attrs: {}, children: [], parent: null, text: '' }
  let cur = root
  const open = (tag: string, attrs: Record<string, string>) => {
    const n: HNode = { tag, attrs, children: [], parent: cur, text: '' }
    cur.children.push(n)
    return n
  }
  const has = (tag: string) => {
    for (let n: HNode | null = cur; n && n !== root; n = n.parent) if (n.tag === tag) return true
    return false
  }
  const closeTo = (tag: string) => {
    for (let n: HNode | null = cur; n && n !== root; n = n.parent)
      if (n.tag === tag) {
        cur = n.parent ?? root
        return
      }
  }
  const re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g
  let at = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    if (m.index > at) {
      const t = html.slice(at, m.index)
      if (t) cur.children.push({ tag: '#text', attrs: {}, children: [], parent: cur, text: decode(t) })
    }
    at = re.lastIndex
    if (m[1]) {
      closeTo(m[1].toLowerCase())
      continue
    }
    if (!m[2]) continue
    const tag = m[2].toLowerCase()
    if (tag === 'p' || CLOSES_P.has(tag)) if (has('p') && cur.tag === 'p') cur = cur.parent ?? root
    const ends = SIBLING_ENDS[tag]
    if (ends && ends.includes(cur.tag)) cur = cur.parent ?? root
    const node = open(tag, parseAttrs(m[3] ?? ''))
    if (VOID.has(tag) || m[4] === '/') continue
    if (RAW.has(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, 'ig')
      end.lastIndex = at
      const e = end.exec(html)
      node.text = html.slice(at, e ? e.index : html.length)
      at = re.lastIndex = e ? end.lastIndex : html.length
      continue
    }
    cur = node
  }
  if (at < html.length) cur.children.push({ tag: '#text', attrs: {}, children: [], parent: cur, text: decode(html.slice(at)) })
  return root
}

export function walk(n: HNode, fn: (n: HNode) => void) {
  for (const c of n.children) {
    fn(c)
    walk(c, fn)
  }
}
export function all(n: HNode, pred: (n: HNode) => boolean): HNode[] {
  const out: HNode[] = []
  walk(n, (x) => pred(x) && out.push(x))
  return out
}
export function textOf(n: HNode): string {
  if (n.tag === '#text') return n.text
  if (n.tag === 'script' || n.tag === 'style') return ''
  return n.children.map(textOf).join('')
}
const closest = (n: HNode, pred: (n: HNode) => boolean): HNode | null => {
  for (let p = n.parent; p; p = p.parent) if (pred(p)) return p
  return null
}
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

// ---- the checks -----------------------------------------------------------------------------------

/** Every element of the page kit (docs/show-kit.md). */
export const KIT_ELEMENTS = new Set([
  'qf-bar-chart', 'qf-line-chart', 'qf-donut', 'qf-stats', 'qf-stat', 'qf-sparkline', 'qf-table', 'qf-options', 'qf-rank', 'qf-kanban',
  'qf-slider', 'qf-rating', 'qf-tags', 'qf-compare', 'qf-timeline', 'qf-tabs', 'qf-callout', 'qf-code', 'qf-diff', 'qf-question', 'qf-option',
])
/** Kit elements that are answer fields when they have a name. */
const KIT_INPUTS = new Set(['qf-rank', 'qf-kanban', 'qf-options', 'qf-slider', 'qf-rating', 'qf-tags', 'qf-question'])
/** Kit elements that show nothing without data. */
const KIT_NEEDS_DATA = new Set(['qf-bar-chart', 'qf-line-chart', 'qf-donut', 'qf-table', 'qf-options', 'qf-rank', 'qf-kanban', 'qf-timeline'])

const FIELD = (n: HNode) => (n.tag === 'input' && !/^(submit|button|reset|image|hidden)$/i.test(n.attrs.type ?? '')) || n.tag === 'select' || n.tag === 'textarea'
const COLOR_RE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(|\b(?:white|black|gray|grey|silver|navy|maroon|teal|olive|purple|fuchsia|aqua|lime|yellow|orange|red|green|blue|whitesmoke|ghostwhite|aliceblue|beige|ivory|linen|snow|gainsboro|lightgray|lightgrey|darkgray|darkgrey|dimgray|slategray|slategrey)\b/i
/** Selectors that paint the whole page or a large part of it. */
const BIG_AREA = /(^|[\s,>+~])(html|body|:root|main|#app|#root|\.app|\.page|\.container|\.wrapper|\.layout|\.content)(?=$|[\s,>+~.:#[{])/i

export interface LintOptions {
  /** A title was given on the command line (`--title`). */
  title?: string | null
  /** The page's size in bytes (default: its UTF-8 length). */
  bytes?: number
}

/** Largest page that shows without a size warning. */
export const LARGE_PAGE_BYTES = 768 * 1024

export function lintPage(html: string, o: LintOptions = {}): LintWarning[] {
  const out: LintWarning[] = []
  const counts = new Map<string, number>()
  const warn = (code: string, message: string, hint: string) => {
    const n = counts.get(code) ?? 0
    counts.set(code, n + 1)
    if (n < 3) out.push({ code, message, hint })
  }
  const doc = parseHtml(html)
  const els = all(doc, (n) => n.tag !== '#text')
  const scripts = els.filter((n) => n.tag === 'script' && !n.attrs.src && !/json|template|text\/x-/i.test(n.attrs.type ?? ''))
  const code = scripts.map((s) => s.text).join('\n')
  const css = els.filter((n) => n.tag === 'style').map((s) => s.text).join('\n')
  const inline = els.filter((n) => n.attrs.style).map((n) => ({ n, css: n.attrs.style }))

  // Title
  const title = els.find((n) => n.tag === 'title')
  if (!(title && squash(title.text)) && !o.title)
    warn('no-title', 'The page has no <title>: the card shows the file name and the page gets no header.', 'Add <title>What this shows</title>, and <meta name="description" content="…"> for an intro line under it.')

  // Size
  const bytes = o.bytes ?? new TextEncoder().encode(html).length
  if (bytes > LARGE_PAGE_BYTES)
    warn('large-page', `The page is ${Math.round(bytes / 1024)} KB; large pages load slowly in the chat.`, 'Inline less data: aggregate it, sample it, or shrink images.')

  // Sizing
  const sizing = css + '\n' + inline.map((x) => x.css).join(';')
  let widest = 0
  for (const m of sizing.matchAll(/(?:^|[;{\s])(?:min-)?width\s*:\s*(\d+(?:\.\d+)?)px/gi)) widest = Math.max(widest, Number(m[1]))
  // Width attributes (images, canvases and SVG with a viewBox shrink to fit by default).
  for (const n of els)
    if ((n.tag === 'table' || n.tag === 'div' || n.tag === 'iframe' || (n.tag === 'svg' && !n.attrs.viewbox)) && /^\d+(px)?$/.test(n.attrs.width ?? ''))
      widest = Math.max(widest, parseInt(n.attrs.width, 10))
  // Grid columns of fixed size: repeat(4, 260px) or 300px 300px 300px add up.
  for (const m of sizing.matchAll(/grid-template-columns\s*:\s*([^;}]+)/gi)) {
    const cols = m[1].replace(/repeat\(\s*(\d+)\s*,\s*([^()]+?)\)/g, (_, n: string, t: string) => Array(Number(n)).fill(t.trim()).join(' '))
    if (/fr|%|auto|minmax|fit-content|min-content|max-content/.test(cols)) continue
    widest = Math.max(widest, [...cols.matchAll(/(\d+(?:\.\d+)?)px/g)].reduce((a, x) => a + Number(x[1]), 0))
  }
  if (widest > 600)
    warn('fixed-width', `Something is ${widest}px wide; the chat column is 400–1000px, so it may not fit.`, 'Use max-width with a %, flex or grid, or a viewBox for SVG; let wide tables scroll in their own box (overflow-x: auto).')
  if (/(?:^|[^\w-])\d+(?:\.\d+)?(?:d|s|l)?v[hw]\b/i.test(sizing))
    warn('viewport-units', 'The page sizes things with vw / vh: in the chat the frame grows with its content, so viewport units make it jump or stretch.', 'Use px, %, flex or grid instead of vw / vh (and never height: 100vh).')

  // Colors
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: squash(m[1]), body: m[2] }))
  const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/gi
  const bigBg = rules.filter((r) => BIG_AREA.test(r.sel) && [...r.body.matchAll(bg)].some((m) => COLOR_RE.test(m[1]) && !/var\(/.test(m[1])))
  const bigInline = inline.filter((x) => /^(html|body|main)$/.test(x.n.tag) && [...x.css.matchAll(bg)].some((m) => COLOR_RE.test(m[1]) && !/var\(/.test(m[1])))
  if (bigBg.length || bigInline.length)
    warn('fixed-background', `The page paints ${bigBg[0]?.sel.split(',')[0] ?? bigInline[0].n.tag} with a fixed color; it will not match the chat in light or dark mode.`, 'Use var(--qf-bg) / var(--qf-surface) for backgrounds and var(--qf-text) for text.')
  const literal = (css + ';' + inline.map((x) => x.css).join(';')).split(/[;{}]/).filter((d) => /^\s*(?:color|background(?:-color)?|border(?:-[a-z]+)?|fill|stroke)\s*:/i.test(d) && COLOR_RE.test(d.split(':').slice(1).join(':')) && !/var\(/.test(d))
  if (literal.length >= 8 && !/var\(--qf-/.test(html))
    warn('no-theme-colors', `The page sets ${literal.length} fixed colors and none of the theme variables.`, 'Use the --qf-* variables (--qf-text, --qf-muted, --qf-border, --qf-accent, --qf-series-1…8) so the page follows the chat theme.')

  // Resources
  const external = new Set<string>()
  const local = new Set<string>()
  const url = (u: string | undefined) => {
    const v = (u ?? '').trim()
    if (!v || /^(data:|blob:|#|about:|javascript:|mailto:)/i.test(v)) return
    if (/^(https?:)?\/\//i.test(v)) external.add(v)
    else local.add(v)
  }
  for (const n of els) {
    if (n.tag === 'script' && n.attrs.src !== undefined) url(n.attrs.src)
    else if (n.tag === 'link' && /stylesheet|icon|preload|modulepreload/i.test(n.attrs.rel ?? '')) url(n.attrs.href)
    else if (/^(img|source|video|audio|track|embed)$/.test(n.tag)) {
      url(n.attrs.src)
      for (const s of (n.attrs.srcset ?? '').split(',')) url(s.trim().split(/\s+/)[0])
    } else if (n.tag === 'object') url(n.attrs.data)
    else if (n.tag === 'image' || n.tag === 'use') url(n.attrs.href ?? n.attrs['xlink:href'])
  }
  for (const m of (css + ';' + inline.map((x) => x.css).join(';')).matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)|@import\s+(["'])([^"']+)\3/gi)) url(m[2] ?? m[4])
  if (external.size)
    warn('external-resource', `The page loads ${external.size === 1 ? 'a file' : `${external.size} files`} from the network (${[...external][0].slice(0, 80)}); pages cannot reach the network, so ${external.size === 1 ? 'it is' : 'they are'} blocked.`, 'Inline it: <style>, <script>, SVG, or data: URLs for images and fonts. No CDNs or web fonts.')
  if (local.size)
    warn('local-resource', `The page refers to ${local.size === 1 ? 'a file' : `${local.size} files`} by path (${[...local][0].slice(0, 80)}); the shown copy cannot read files, so ${local.size === 1 ? 'it does' : 'they do'} not load.`, 'Embed it as a data: URL (base64) or inline SVG.')
  if (els.some((n) => n.tag === 'iframe' || n.tag === 'frame'))
    warn('nested-frame', 'The page has an <iframe>; pages cannot nest frames, so it stays empty.', 'Put the content in the page itself.')
  if (/\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\s*\(|\bEventSource\s*\(/.test(code))
    warn('network-call', 'A script calls the network (fetch / XMLHttpRequest / WebSocket); it is blocked in the chat.', 'Inline the data as JSON in the page.')

  // Scripts that do not parse
  for (const s of scripts) {
    if (/module/i.test(s.attrs.type ?? '')) continue
    try {
      // eslint-disable-next-line no-new-func
      new Function(s.text)
    } catch (e) {
      warn('script-syntax', `A <script> does not parse: ${(e as Error).message}.`, 'Fix the syntax; nothing in that script runs.')
    }
  }

  // Forms and answers
  const manual = /\bqf\.(?:save|submit)\s*\(\s*[^)\s]/.test(code) || els.some((n) => n.tag === 'meta' && n.attrs.name === 'qf-answers' && n.attrs.content === 'manual')
  const forms = els.filter((n) => n.tag === 'form')
  if (!manual) {
    const unnamed = els.filter((n) => FIELD(n) && !n.attrs.name && closest(n, (p) => p.tag === 'form') && !closest(n, (p) => p.tag.startsWith('qf-')))
    if (unnamed.length) {
      const what = unnamed[0]
      const label = labelText(doc, what)
      warn('field-no-name', `${unnamed.length === 1 ? 'A field' : `${unnamed.length} fields`} in the form ${unnamed.length === 1 ? 'has' : 'have'} no name${label ? ` (“${label.slice(0, 60)}”)` : ''}, so the answer leaves ${unnamed.length === 1 ? 'it' : 'them'} out.`, 'Give every field a name="…" (radio / checkbox groups share one).')
    }
    const kitNoName = els.filter((n) => KIT_INPUTS.has(n.tag) && !n.attrs.name && closest(n, (p) => p.tag === 'form'))
    if (kitNoName.length) warn('field-no-name', `<${kitNoName[0].tag}> in the form has no name, so its value is not part of the answer.`, `Add name="…" to <${kitNoName[0].tag}>.`)
  }
  for (const f of forms) {
    if (!/^(off|false|none|no)$/i.test(f.attrs['data-qf-steps'] ?? '')) continue
    const q = countQuestions(f)
    if (q >= 6) warn('many-questions', `A form asks ${q} questions at once with steps turned off (data-qf-steps="off").`, 'Drop data-qf-steps="off" so it asks one question at a time, or split it into fewer questions.')
  }
  // Choice groups: labels missing or the same
  const groups = new Map<string, { n: HNode; label: string }[]>()
  for (const n of els) {
    if (n.tag !== 'input' || !/^(radio|checkbox)$/i.test(n.attrs.type ?? '')) continue
    const form = closest(n, (p) => p.tag === 'form')
    const key = `${form ? forms.indexOf(form) : -1}|${n.attrs.type}|${n.attrs.name ?? `#${els.indexOf(n)}`}`
    const g = groups.get(key) ?? []
    g.push({ n, label: labelText(doc, n) || squash(n.attrs['aria-label'] ?? n.attrs.title ?? '') })
    groups.set(key, g)
  }
  for (const g of groups.values()) {
    const blank = g.filter((x) => !x.label)
    if (blank.length) {
      const v = blank[0].n.attrs.value
      warn('choice-no-label', `${blank.length === 1 ? 'An option' : `${blank.length} options`} of “${g[0].n.attrs.name ?? 'a group'}” ${blank.length === 1 ? 'has' : 'have'} no label text${v ? ` (value “${v}”)` : ''}; the user sees a bare button.`, 'Wrap each input in a <label> with its text: <label><input type="radio" name="x" value="a"> Option A</label>.')
    }
    if (g.length < 2) continue
    const seen = new Map<string, number>()
    for (const x of g) if (x.label) seen.set(x.label.toLowerCase(), (seen.get(x.label.toLowerCase()) ?? 0) + 1)
    const dup = [...seen.entries()].find(([, k]) => k > 1)
    if (dup)
      warn('choice-duplicate', `Options of “${g[0].n.attrs.name ?? 'a group'}” look the same (“${dup[0].slice(0, 60)}” ${dup[1]} times).`, 'Give each option its own words; put the difference first, details in a <small> description.')
  }

  // Kit elements
  const known = (t: string) => KIT_ELEMENTS.has(t)
  for (const n of els) {
    if (!n.tag.startsWith('qf-')) continue
    if (!known(n.tag)) {
      warn('unknown-element', `<${n.tag}> is not a kit element; it renders as plain text.`, 'Use one of the components listed by `quadflow show kit` (e.g. qf-bar-chart, qf-table, qf-question).')
      continue
    }
    const js = n.children.find((c) => c.tag === 'script' && /json/i.test(c.attrs.type ?? ''))
    let data: unknown = undefined
    if (js) {
      try {
        data = JSON.parse(js.text)
      } catch (e) {
        warn('bad-json', `The JSON data inside <${n.tag}> is not valid: ${(e as Error).message}.`, 'Check commas, quotes (JSON needs "double" quotes) and brackets.')
        continue
      }
    } else if (n.attrs.data !== undefined) {
      try {
        data = JSON.parse(n.attrs.data)
      } catch (e) {
        warn('bad-json', `The data="…" of <${n.tag}> is not valid JSON: ${(e as Error).message}.`, 'Put the data in a child <script type="application/json"> instead.')
        continue
      }
    }
    // Live data (`quadflow show data`) fills it: data-from="key", or the key named like its id.
    const setByScript = /\.data\s*=/.test(code) || n.attrs['data-from'] !== undefined || (n.attrs.id !== undefined && /show data|qf:data|qf\.data/.test(html))
    if (KIT_NEEDS_DATA.has(n.tag) && data === undefined && !setByScript)
      warn('kit-no-data', `<${n.tag}> has no data, so it shows nothing.`, `Put its data as JSON in a child <script type="application/json"> (see \`quadflow show kit\`).`)
    else if (data !== undefined && KIT_NEEDS_DATA.has(n.tag) && isEmptyData(data) && !setByScript)
      warn('kit-no-data', `The data of <${n.tag}> is empty.`, 'Check the JSON shape in `quadflow show kit`.')
    if (n.tag === 'qf-question') {
      const type = (n.attrs.type ?? '').toLowerCase()
      const opts = n.children.filter((c) => c.tag === 'qf-option' || c.tag === 'option').length + (Array.isArray((data as { options?: unknown[] })?.options) ? (data as { options: unknown[] }).options.length : Array.isArray(data) ? (data as unknown[]).length : 0)
      if ((type === 'choice' || type === 'multi') && opts === 0) warn('question-no-options', `<qf-question type="${type}"> has no options.`, 'Add <qf-option value="…" title="…"> children or {"options": […]} JSON.')
      else if (opts === 1 && type !== 'multi') warn('question-no-options', '<qf-question> has a single option: there is nothing to choose.', 'Offer at least two options, or ask with type="text".')
      if (!n.attrs.title && !n.attrs.name) warn('field-no-name', '<qf-question> has no title and no name.', 'Give it title="The question" and name="key".')
    }
  }
  return out
}

function isEmptyData(v: unknown): boolean {
  if (v === null) return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (Array.isArray(o.rows)) return o.rows.length === 0
    if (Array.isArray(o.options)) return o.options.length === 0
    if (Array.isArray(o.columns) && !('rows' in o)) return (o.columns as unknown[]).length === 0
    if (Array.isArray(o.series)) return o.series.length === 0
    return Object.keys(o).length === 0
  }
  return false
}

/** The text of a field's label (wrapping <label>, or <label for>), without its own options. */
function labelText(doc: HNode, field: HNode): string {
  const wrap = closest(field, (p) => p.tag === 'label')
  if (wrap) return squash(textOf(wrap))
  const id = field.attrs.id
  if (id) {
    const l = all(doc, (n) => n.tag === 'label' && n.attrs.for === id)[0]
    if (l) return squash(textOf(l))
  }
  return ''
}

/** Questions in a form: fieldsets, named kit inputs and the distinct named fields outside them. */
export function countQuestions(form: HNode): number {
  let n = 0
  const names = new Set<string>()
  const visit = (x: HNode, inGroup: boolean) => {
    for (const c of x.children) {
      if (c.tag === 'fieldset') {
        n++
        visit(c, true)
      } else if (KIT_INPUTS.has(c.tag) && c.attrs.name) {
        if (!inGroup) n++
      } else if (FIELD(c)) {
        if (!inGroup) names.add(c.attrs.name ?? `#${n}-${names.size}`)
      } else visit(c, inGroup)
    }
  }
  visit(form, false)
  return n + names.size
}

/** Human output of warnings (after the command's own lines). */
export function formatWarnings(ws: readonly LintWarning[], heading = 'Warnings', advice = 'fix them and show the page again, once'): string {
  if (!ws.length) return ''
  return `${heading} (${advice}):\n` + ws.map((w) => `  - [${w.code}] ${w.message}\n      ${w.hint}`).join('\n')
}

/** Render problems (snapshot) that a lint warning already names: left out. */
export function dedupeRender(problems: readonly LintWarning[], lint: readonly LintWarning[]): LintWarning[] {
  const has = (c: string) => lint.some((w) => w.code === c)
  return problems.filter((p) => {
    if ((p.code === 'render-blocked' || p.code === 'render-broken-image') && (has('external-resource') || has('local-resource') || has('nested-frame') || has('network-call'))) return false
    if (p.code === 'render-kit-error' && (has('bad-json') || has('kit-no-data')) && /not valid|no data|empty/i.test(p.message)) return false
    if (p.code === 'render-error' && has('script-syntax') && /SyntaxError|Unexpected|Invalid or unexpected/.test(p.message)) return false
    return true
  })
}
