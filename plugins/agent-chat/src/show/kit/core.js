/*
 * Agent Chat page kit: custom elements for pages shown with `quadflow show` (docs/show.md).
 * The kit's files (core.js, charts.js, inputs.js, display.js) run as one function body (see
 * index.ts), injected after the page bridge and forms.js only into pages that use a <qf-…>
 * element. Light DOM (the page's CSS and the theme variables reach inside), styled by kit.css.
 *
 * Convention: data as JSON in a child <script type="application/json"> (or el.data = {…});
 * options as attributes. An element with name="…" is an answer field: it keeps its value as JSON
 * in a hidden <input name data-qf-json> that the bridge captures, restores and locks like any
 * field; required="" makes it required.
 */
var K = {}
// ---- pure helpers (exported for the tests) ---------------------------------------------------
var num = (K.num = function (v) {
  var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[, _$]/g, ''))
  return isFinite(n) ? n : 0
})
function trim1(x) { return (Math.round(x * 10) / 10).toString() }
/** 1,284 / 12.9K / 4.2M with an optional prefix ($) and unit (%, ms). */
K.fmt = function (n, o) {
  o = o || {}
  var a = Math.abs(n), s
  if (a >= 1e9) s = trim1(a / 1e9) + 'B'
  else if (a >= 1e6) s = trim1(a / 1e6) + 'M'
  else if (a >= 1e4 && o.compact !== false) s = trim1(a / 1e3) + 'K'
  else s = (Math.round(a * 100) / 100).toLocaleString('en-US')
  var u = o.unit || ''
  return (n < 0 ? '−' : '') + (o.prefix || '') + s + (u ? (/^[%°]/.test(u) ? u : ' ' + u) : '')
}
/** Round axis ticks covering [min, max]. */
K.ticks = function (min, max, count) {
  count = count || 5
  if (min === max) { if (max === 0) max = 1; else if (max > 0) min = 0; else max = 0 }
  var span = max - min, step = Math.pow(10, Math.floor(Math.log10(span / count))), err = (count * step) / span
  if (err <= 0.15) step *= 10
  else if (err <= 0.35) step *= 5
  else if (err <= 0.75) step *= 2
  var lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = []
  for (var v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v / step) * step)
  return out
}
/**
 * Chart data → {labels, series:[{name, values}]}. Takes {labels, series:[{name, values}]},
 * {labels, values}, {data:{a:1}}, {a:1, b:2}, [{label, value}] or [{label, s1, s2}].
 */
K.series = function (raw) {
  if (!raw) return { labels: [], series: [] }
  if (Array.isArray(raw)) {
    if (!raw.length) return { labels: [], series: [] }
    if (typeof raw[0] !== 'object') return { labels: raw.map(function (_, i) { return String(i + 1) }), series: [{ name: '', values: raw.map(num) }] }
    var lk = 'label' in raw[0] ? 'label' : 'name' in raw[0] ? 'name' : Object.keys(raw[0])[0]
    var keys = Object.keys(raw[0]).filter(function (k) { return k !== lk && k !== 'color' })
    return {
      labels: raw.map(function (r) { return String(r[lk]) }),
      series: keys.map(function (k) { return { name: k === 'value' ? '' : k, values: raw.map(function (r) { return num(r[k]) }) } }),
    }
  }
  if (raw.series || raw.values) {
    var ser = raw.series
      ? raw.series.map(function (s, i) { return { name: s.name != null ? String(s.name) : 'Series ' + (i + 1), values: (s.values || s.data || []).map(num) } })
      : [{ name: raw.name || '', values: raw.values.map(num) }]
    var n = ser.reduce(function (m, s) { return Math.max(m, s.values.length) }, 0)
    var labels = (raw.labels || raw.x || []).map(String)
    for (var i = labels.length; i < n; i++) labels.push(String(i + 1))
    return { labels: labels, series: ser }
  }
  var obj = raw.data && typeof raw.data === 'object' ? raw.data : raw
  if (Array.isArray(obj)) return K.series(obj)
  var ks = Object.keys(obj)
  return { labels: ks, series: [{ name: raw.name || '', values: ks.map(function (k) { return num(obj[k]) }) }] }
}
/** Strings or objects → [{id, label, …}] (id from id / value / label). */
K.items = function (raw) {
  return (Array.isArray(raw) ? raw : []).map(function (x, i) {
    if (typeof x !== 'object' || x === null) return { id: String(x), label: String(x) }
    var o = {}, k
    for (k in x) o[k] = x[k]
    o.label = String(x.label != null ? x.label : x.title != null ? x.title : x.name != null ? x.name : x.id != null ? x.id : i + 1)
    o.id = String(x.id != null ? x.id : x.value != null ? x.value : o.label)
    return o
  })
}
/** Kanban data → [{id, title, cards:[{id, label, …}]}]. */
K.board = function (raw) {
  var cols = Array.isArray(raw) ? raw : raw && raw.columns ? raw.columns : []
  return cols.map(function (c, i) {
    var title = String(c.title != null ? c.title : c.name != null ? c.name : c.id != null ? c.id : 'Column ' + (i + 1))
    return { id: String(c.id != null ? c.id : title), title: title, cards: K.items(c.cards || c.items || []) }
  })
}
/** The board as an answer: {columnId: [cardIds]}. */
K.boardValue = function (cols) {
  var v = {}
  cols.forEach(function (c) { v[c.id] = c.cards.map(function (x) { return x.id }) })
  return v
}
/** A saved {columnId: [cardIds]} applied to a board (cards it does not name stay where they were). */
K.boardRestore = function (cols, v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return cols
  var byId = {}, placed = {}
  cols.forEach(function (c) { c.cards.forEach(function (x) { byId[x.id] = x }) })
  var out = cols.map(function (c) {
    var ids = Array.isArray(v[c.id]) ? v[c.id] : []
    var cards = []
    ids.forEach(function (id) { if (byId[id] && !placed[id]) { placed[id] = 1; cards.push(byId[id]) } })
    return { id: c.id, title: c.title, cards: cards }
  })
  cols.forEach(function (c, i) { c.cards.forEach(function (x) { if (!placed[x.id]) { placed[x.id] = 1; out[i].cards.push(x) } }) })
  return out
}
/** A saved order (ids) applied to items; items it does not name keep their order at the end. */
K.order = function (items, ids) {
  if (!Array.isArray(ids)) return items.slice()
  var by = {}, out = []
  items.forEach(function (x) { by[x.id] = x })
  ids.forEach(function (id) { if (by[id]) { out.push(by[id]); delete by[id] } })
  items.forEach(function (x) { if (by[x.id]) out.push(x) })
  return out
}
K.move = function (arr, from, to) {
  var a = arr.slice(), x = a.splice(from, 1)[0]
  a.splice(Math.max(0, Math.min(a.length, to)), 0, x)
  return a
}
/** Line diff (LCS): [{t: ' ' | '-' | '+', a, b, text}] with old / new line numbers. */
K.diff = function (before, after) {
  var A = String(before == null ? '' : before).replace(/\r\n/g, '\n').split('\n')
  var B = String(after == null ? '' : after).replace(/\r\n/g, '\n').split('\n')
  var n = A.length, m = B.length, out = [], i, j
  if (n * m > 4e6) {
    A.forEach(function (t, k) { out.push({ t: '-', a: k + 1, b: null, text: t }) })
    B.forEach(function (t, k) { out.push({ t: '+', a: null, b: k + 1, text: t }) })
    return out
  }
  var L = []
  for (i = 0; i <= n; i++) L.push(new Uint32Array(m + 1))
  for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  i = 0
  j = 0
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { out.push({ t: ' ', a: i + 1, b: j + 1, text: A[i] }); i++; j++ }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { out.push({ t: '-', a: i + 1, b: null, text: A[i] }); i++ }
    else { out.push({ t: '+', a: null, b: j + 1, text: B[j] }); j++ }
  }
  return out
}
/** Table data → {columns:[{key, label, type}], rows:[{…}]} (rows may be arrays). */
K.table = function (raw) {
  raw = raw || {}
  var rows = Array.isArray(raw) ? raw : raw.rows || []
  var cols = Array.isArray(raw) ? null : raw.columns
  if (rows.length && Array.isArray(rows[0])) {
    var names = (cols || rows[0].map(function (_, i) { return 'Column ' + (i + 1) })).map(function (c) { return typeof c === 'object' ? c : { key: String(c), label: String(c) } })
    rows = rows.map(function (r) { var o = {}; names.forEach(function (c, i) { o[c.key] = r[i] }); return o })
    cols = names
  }
  if (!cols) cols = rows.length ? Object.keys(rows[0]).filter(function (k) { return k !== 'id' }) : []
  var NUM = /^[-−]?[$€£]?[\d,]*\.?\d+\s*(%|[kKMB])?$/
  cols = cols.map(function (c) {
    var o = typeof c === 'object' ? { key: String(c.key != null ? c.key : c.label), label: c.label, type: c.type } : { key: String(c) }
    if (o.label == null) o.label = o.key
    if (!o.type) {
      var vals = rows.map(function (r) { return r[o.key] }).filter(function (v) { return v != null && v !== '' })
      o.type = vals.length && vals.every(function (v) { return typeof v === 'number' || NUM.test(String(v).trim()) }) ? 'number' : 'text'
    }
    return o
  })
  return { columns: cols, rows: rows }
}
K.rowId = function (row, i, cols) { return row.id != null ? String(row.id) : cols[0] && row[cols[0].key] != null ? String(row[cols[0].key]) : String(i) }
K.sortRows = function (rows, col, dir) {
  var k = col.key, isNum = col.type === 'number'
  return rows.slice().sort(function (a, b) {
    var x = a[k], y = b[k], r
    if (x == null || x === '') return 1
    if (y == null || y === '') return -1
    r = isNum ? num(String(x).replace('−', '-')) - num(String(y).replace('−', '-')) : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })
    return dir === 'desc' ? -r : r
  })
}
K.filterRows = function (rows, q, cols) {
  q = String(q || '').trim().toLowerCase()
  if (!q) return rows
  return rows.filter(function (r) { return cols.some(function (c) { return String(r[c.key] == null ? '' : r[c.key]).toLowerCase().indexOf(q) >= 0 }) })
}
// ---- <qf-question> data (questions.js) ---------------------------------------------------------
var QF_Q_TYPES = { choice: 1, multi: 1, text: 1, scale: 1 }
/** Options from JSON or <qf-option> children: [{value, title, desc, icon, preview (HTML string or node)}]. */
K.qOptions = function (raw, kids) {
  var list = raw && Array.isArray(raw.options) ? raw.options : Array.isArray(raw) ? raw : []
  var out = list.map(function (o, i) {
    if (typeof o !== 'object' || o === null) return { value: String(o), title: String(o) }
    var t = o.title != null ? o.title : o.label != null ? o.label : o.value != null ? o.value : o.id != null ? o.id : 'Option ' + (i + 1)
    return { value: String(o.value != null ? o.value : o.id != null ? o.id : t), title: String(t), desc: o.desc || o.description || '', icon: o.icon || '', preview: o.preview || '', recommended: !!o.recommended }
  })
  ;(kids || []).forEach(function (n) {
    if (!n || n.nodeType !== 1 || (n.localName !== 'qf-option' && n.localName !== 'option')) return
    var g = function (k) { return n.getAttribute(k) || '' }
    var title = g('title') || g('label') || (n.localName === 'option' ? n.textContent.trim() : '') || g('value')
    var icon = g('icon'), iconEl = n.querySelector('[data-qf-icon],[slot=icon]')
    var pv = n.querySelector('[data-qf-preview]'), preview = ''
    if (n.localName === 'qf-option') {
      if (iconEl) { icon = iconEl; iconEl.remove() }
      if (pv) preview = pv
      else if (n.textContent.trim() || n.querySelector('*')) { preview = d.createElement('div'); while (n.firstChild) preview.appendChild(n.firstChild) }
    }
    out.push({ value: g('value') || title, title: title, desc: g('desc') || g('description'), icon: icon, preview: preview, recommended: n.hasAttribute('recommended') })
  })
  return out
}
K.qType = function (t, hasOptions) { t = String(t || '').toLowerCase(); return QF_Q_TYPES[t] ? t : t === 'radio' || t === 'single' ? 'choice' : t === 'checkbox' || t === 'checkboxes' ? 'multi' : hasOptions ? 'choice' : 'text' }
/** The value in words (the step-by-step review). */
K.qWords = function (type, opts, v, scale) {
  if (v === null || v === undefined || v === '') return ''
  var name = function (x) { for (var i = 0; i < opts.length; i++) if (opts[i].value === String(x)) return opts[i].title; return String(x) }
  if (type === 'multi') { var m = (Array.isArray(v) ? v : [v]).map(name); return m.length > 1 ? m.map(function (x) { return '• ' + x }).join(String.fromCharCode(10)) : m.join('') }
  if (type === 'choice') return name(v)
  if (type === 'scale') { var l = scale && scale.labels && scale.labels[v - scale.min]; return v + ' of ' + (scale ? scale.max : '') + (l ? ' · ' + l : '') }
  return String(v)
}
// ---- live data (`quadflow show data`): which value a component gets, and how it applies ----------
var hasOwn = function (o, k) { return !!o && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k) }
/** A dotted path into data: `tests.passed`, `rows.0.name` ('' = all of it); undefined when missing. */
K.at = function (o, p) {
  if (p == null || p === '') return o
  var k = String(p).split('.'), i
  for (i = 0; i < k.length; i++) { if (o == null || typeof o !== 'object') return undefined; o = o[k[i]] }
  return o
}
/** The pushed value for a component: data-from="path", else the key named like its id, else its name. */
K.dataFor = function (from, id, name, data) {
  if (from != null) { var v = K.at(data, from); return v === undefined ? { found: false } : { found: true, value: v } }
  if (id && hasOwn(data, id)) return { found: true, value: data[id] }
  if (name && hasOwn(data, name)) return { found: true, value: data[name] }
  return { found: false }
}
/** Components configured by attributes: a pushed object sets these (and `text` / `code` the body). */
var LIVE_ATTRS = {
  'qf-stat': ['label', 'value', 'delta', 'good', 'note', 'trend', 'vs', 'unit', 'prefix'],
  'qf-sparkline': ['values', 'width', 'height', 'area'],
  'qf-slider': ['min', 'max', 'step', 'unit', 'prefix', 'label', 'labels'],
  'qf-rating': ['max', 'label', 'labels', 'placeholder'],
  'qf-callout': ['type', 'heading'],
  'qf-code': ['lang', 'filename', 'lines'],
  'qf-compare': ['before', 'after', 'before-label', 'after-label'],
  'qf-tags': ['suggestions', 'placeholder', 'label', 'max'],
  'qf-tabs': [],
}
K.LIVE_ATTRS = LIVE_ATTRS
/**
 * How a pushed value applies to a component: {data?, hasData, attrs?, text?, tab?}.
 * `{$data, $attrs, $text}` says it explicitly for any component; otherwise data components take
 * the value as their data (what their JSON child holds) and attribute components (qf-stat,
 * qf-sparkline numbers, qf-slider, qf-rating, qf-callout, qf-code, qf-compare) take an object's
 * keys as attributes; a string is a callout's / code's text, a number a stat's value; qf-tabs
 * takes the tab to show (index or label).
 */
K.plan = function (tag, v) {
  var out = { hasData: false }
  if (v && typeof v === 'object' && !Array.isArray(v) && ('$data' in v || '$attrs' in v || '$text' in v)) {
    if ('$data' in v) { out.hasData = true; out.data = v.$data }
    if (v.$attrs && typeof v.$attrs === 'object') out.attrs = v.$attrs
    if (v.$text != null) out.text = String(v.$text)
    return out
  }
  var a = LIVE_ATTRS[tag]
  if (tag === 'qf-tabs') { out.tab = v && typeof v === 'object' ? v.active : v; return out }
  if (a) {
    if (tag === 'qf-sparkline' && Array.isArray(v)) { out.attrs = { values: v }; return out }
    if (typeof v === 'string' && (tag === 'qf-code' || tag === 'qf-callout')) { out.text = v; return out }
    if ((typeof v === 'number' || typeof v === 'string') && tag === 'qf-stat') { out.attrs = { value: v }; return out }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.attrs = {}
      Object.keys(v).forEach(function (k) { if (a.indexOf(k) >= 0) out.attrs[k] = v[k] })
      var t = v.text != null ? v.text : v.code != null ? v.code : v.body
      if (t != null && (tag === 'qf-code' || tag === 'qf-callout')) out.text = String(t)
    }
    return out
  }
  out.hasData = true
  out.data = v
  return out
}
/**
 * A component's data after a push: an object is merged into the current object (top-level keys,
 * so `{"rows": [...]}` keeps a table's columns, `{"values": [...]}` a chart's title data); anything
 * else, or `{$data}` (explicit), replaces it.
 */
K.mergeData = function (old, next, explicit) {
  if (explicit || !next || typeof next !== 'object' || Array.isArray(next) || !old || typeof old !== 'object' || Array.isArray(old)) return next
  var out = {}, k
  for (k in old) out[k] = old[k]
  for (k in next) out[k] = next[k]
  return out
}
/** An attribute's text for a pushed value (null / false: remove it; arrays as JSON). */
K.attrText = function (v) {
  if (v === null || v === undefined || v === false) return null
  if (v === true) return ''
  return typeof v === 'object' ? JSON.stringify(v) : String(v)
}
/** The ids a component's data offers (to drop a saved choice that is gone), or null (keep the value). */
K.liveIds = function (tag, data) {
  if (tag === 'qf-options') return K.items(data && data.options ? data.options : data).map(function (x) { return x.id })
  if (tag === 'qf-rank') return K.items(Array.isArray(data) ? data : data && data.items ? data.items : data && data.options).map(function (x) { return x.id })
  if (tag === 'qf-question') return K.qOptions(data, []).map(function (x) { return x.value })
  if (tag === 'qf-table') { var t = K.table(data); return t.rows.map(function (r, i) { return K.rowId(r, i, t.columns) }) }
  if (tag === 'qf-kanban') { var ids = []; K.board(data).forEach(function (c) { c.cards.forEach(function (x) { ids.push(x.id) }) }); return ids }
  return null
}
/**
 * The user's value after new data: what they chose / ordered stays for the items that still
 * exist, removed items are dropped (new items are placed by the component: appended to a ranking,
 * into their own column on a board). Returns {value, changed}.
 */
K.pruneValue = function (tag, value, data) {
  var ids = K.liveIds(tag, data)
  if (!ids || value === null || value === undefined) return { value: value, changed: false }
  var has = {}
  ids.forEach(function (id) { has[String(id)] = 1 })
  if (tag === 'qf-kanban') {
    if (typeof value !== 'object' || Array.isArray(value)) return { value: value, changed: false }
    var cols = {}, changed = false
    K.board(data).forEach(function (c) { cols[c.id] = 1 })
    var out = {}
    Object.keys(value).forEach(function (c) {
      if (!cols[c]) { changed = true; return }
      var l = (Array.isArray(value[c]) ? value[c] : []).filter(function (id) { return has[String(id)] })
      if (l.length !== (value[c] || []).length) changed = true
      out[c] = l
    })
    return { value: changed ? out : value, changed: changed }
  }
  if (Array.isArray(value)) {
    var kept = value.filter(function (id) { return has[String(id)] })
    return kept.length === value.length ? { value: value, changed: false } : { value: kept, changed: true }
  }
  if (tag === 'qf-question' && typeof value !== 'string') return { value: value, changed: false }
  return has[String(value)] ? { value: value, changed: false } : { value: null, changed: true }
}
/** The parts of a number shown as text: "$1,284 ms" → {pre: '$', n: 1284, post: ' ms', dec: 0}. */
K.numParts = function (s) {
  var m = /^([^\d−-]*)([−-]?[\d,]*\.?\d+)(.*)$/.exec(String(s == null ? '' : s))
  if (!m) return null
  var raw = m[2].replace(/,/g, '').replace('−', '-'), dot = raw.indexOf('.')
  return { pre: m[1], n: parseFloat(raw), post: m[3], dec: dot < 0 ? 0 : raw.length - dot - 1, sep: m[2].indexOf(',') >= 0 }
}
if (typeof QF_KIT_EXPORT === 'function') QF_KIT_EXPORT(K)
if (typeof document === 'undefined' || typeof customElements === 'undefined') return

// ---- DOM helpers -------------------------------------------------------------------------------
var d = document, de = d.documentElement, NS = 'http://www.w3.org/2000/svg', uid = 0
function el(tag, cls, text) {
  var e = d.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}
function sv(tag, a) {
  var e = d.createElementNS(NS, tag)
  for (var k in a) if (a[k] != null) e.setAttribute(k, a[k])
  return e
}
function btn(cls, text, title) {
  var b = el('button', cls, text)
  b.type = 'button'
  if (title) { b.title = title; b.setAttribute('aria-label', title) }
  return b
}
function isLocked() { return de.hasAttribute('data-qf-locked') }
function color(i) { return i < 8 ? 'var(--qf-series-' + (i + 1) + ')' : 'var(--qf-muted)' }
var mctx
function textW(s, size, weight) {
  if (!mctx) mctx = d.createElement('canvas').getContext('2d')
  mctx.font = (weight || 400) + ' ' + (size || 12) + 'px ' + (getComputedStyle(de).getPropertyValue('--qf-font') || 'system-ui')
  return mctx.measureText(String(s)).width
}
function fmtOf(e) {
  var o = { unit: e.getAttribute('unit') || '', prefix: e.getAttribute('prefix') || '' }
  return function (n) { return K.fmt(n, o) }
}
function json(text) { try { return JSON.parse(text) } catch (e) { return undefined } }

/** Shared behaviour of every kit element (mixed into each class by define()). */
var Base = {
  connectedCallback: function () {
    var self = this
    this.setAttribute('data-qf-kit', '')
    if (this.getAttribute('name') && !this.__in) this.qfInput()
    if (this.__on) return
    this.__on = true
    var go = function () {
      if (!self.__src) self.__src = self.readSource()
      // Data pushed before it rendered (`quadflow show data`, or a component the page adds later).
      if (window.qf && window.qf.data != null && !self.__liveInit) { self.__liveInit = true; try { liveApply(self, window.qf.data) } catch (e) {} }
      self.qfRender()
      if (self.resizes && window.ResizeObserver) {
        var w0 = self.clientWidth
        new ResizeObserver(function () {
          if (Math.abs(self.clientWidth - w0) > 1) { w0 = self.clientWidth; self.qfRender() }
        }).observe(self)
      }
    }
    // Children (the JSON script) are parsed after the element's start tag.
    if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', go)
    else go()
  },
  readSource: function () {
    var s = this.querySelector(':scope > script[type="application/json"]'), v = null, kids = [], i, n
    if (s) { v = json(s.textContent); if (v === undefined) { this.__err = 'The JSON data inside <' + this.localName + '> is not valid.'; v = null } }
    if (v == null && this.getAttribute('data')) v = json(this.getAttribute('data')) || null
    for (i = 0; i < this.childNodes.length; i++) {
      n = this.childNodes[i]
      if (n !== this.__in && !(n.tagName === 'SCRIPT' && n.type === 'application/json')) kids.push(n)
    }
    return { data: v, kids: kids }
  },
  qfRender: function () {
    var keep = [this.__in, this.querySelector(':scope > script[type="application/json"]')], i
    for (i = this.childNodes.length - 1; i >= 0; i--) if (keep.indexOf(this.childNodes[i]) < 0) this.removeChild(this.childNodes[i])
    if (this.__err) { this.appendChild(el('div', 'qf-k-error', this.__err)); return }
    try { this.render() } catch (e) { this.appendChild(el('div', 'qf-k-error', '<' + this.localName + '>: ' + (e && e.message ? e.message : e))) }
    if (this.__in) this.qfLock(isLocked())
  },
  /** The hidden answer field (name, JSON value). */
  qfInput: function () {
    var self = this, i = d.createElement('input')
    i.type = 'hidden'
    i.name = this.getAttribute('name')
    i.setAttribute('data-qf-json', '')
    if (this.hasAttribute('required')) i.setAttribute('data-qf-required', '')
    this.__in = i
    this.insertBefore(i, this.firstChild)
    i.addEventListener('qf:restore', function () { if (self.__on && self.__src) self.qfRender() })
    return i
  },
  /** The current value (null when there is none). */
  qfGet: function () { return this.__in && this.__in.value ? json(this.__in.value) : null },
  /** Set the value: the bridge saves it as a draft, as if a field was typed in. */
  qfSet: function (v) {
    var self = this
    if (this.__in) {
      this.__in.value = v == null ? '' : JSON.stringify(v)
      this.__in.dispatchEvent(new Event('input', { bubbles: true }))
      this.__in.dispatchEvent(new Event('change', { bubbles: true }))
    } else this.__val = v
    this.dispatchEvent(new CustomEvent('qf:change', { bubbles: true, detail: v }))
    void self
  },
  qfLock: function (on) {
    var c = this.querySelectorAll('button,input:not([type=hidden]),textarea,select'), i
    for (i = 0; i < c.length; i++) c[i].disabled = !!on || c[i].hasAttribute('data-qf-off')
    this.toggleAttribute('data-qf-locked', !!on)
  },
}
function define(name, proto, attrs) {
  var C = function () { return Reflect.construct(HTMLElement, [], C) }
  C.prototype = Object.create(HTMLElement.prototype)
  C.prototype.constructor = C
  Object.setPrototypeOf(C, HTMLElement)
  var k
  for (k in Base) C.prototype[k] = Base[k]
  for (k in proto) C.prototype[k] = proto[k]
  Object.defineProperty(C.prototype, 'data', {
    get: function () { return this.__src ? this.__src.data : null },
    set: function (v) { this.__err = null; this.__src = { data: v, kids: (this.__src && this.__src.kids) || [] }; if (this.__on) this.qfRender() },
  })
  Object.defineProperty(C.prototype, 'value', {
    get: function () { return this.__in ? this.qfGet() : this.__val === undefined ? null : this.__val },
    set: function (v) { this.qfSet(v); if (this.__on) this.qfRender() },
  })
  C.observedAttributes = attrs || []
  C.prototype.attributeChangedCallback = function () { if (this.__on && this.__src && !this.__batch) this.qfRender() }
  if (!customElements.get(name)) customElements.define(name, C)
}
/** The value an input element starts from: the saved answer, else its own default. */
function current(e, dflt) {
  var v = e.__in ? e.qfGet() : e.__val
  return v === null || v === undefined ? dflt : v
}
// Locking and unlocking (bridge: lockFields → `qf:lock`).
addEventListener('qf:lock', function () {
  var l = d.querySelectorAll('[data-qf-kit]'), on = isLocked(), i
  for (i = 0; i < l.length; i++) if (l[i].__in && l[i].qfLock) l[i].qfLock(on)
})

// ---- live data: `quadflow show data` pushes → every bound component re-renders ----------------
var LIVE_MARKS = '.qf-k-bar,.qf-k-line,.qf-k-area,.qf-k-arc,.qf-k-spark-line,.qf-k-spark-area'
/** Glide the marks of a re-rendered chart from where they were (SMIL; same path shape only). */
function morph(old, now) {
  if (!old.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  var a = [], b = [].slice.call(now.querySelectorAll(LIVE_MARKS + ',circle.qf-k-dot,circle.qf-k-spark-dot'))
  old.forEach(function (s) { a.push.apply(a, [].slice.call(s.querySelectorAll(LIVE_MARKS + ',circle.qf-k-dot,circle.qf-k-spark-dot'))) })
  if (a.length !== b.length) return
  var shape = function (dd) { return String(dd || '').replace(/[-\d.e]+/g, '0') }
  b.forEach(function (n, i) {
    var o = a[i], attrs = n.tagName === 'circle' ? ['cx', 'cy'] : ['d']
    attrs.forEach(function (at) {
      var from = o.getAttribute(at), to = n.getAttribute(at)
      if (from == null || to == null || from === to || (at === 'd' && shape(from) !== shape(to))) return
      var an = sv('animate', { attributeName: at, from: from, to: to, dur: '0.45s', begin: 'indefinite', calcMode: 'spline', keySplines: '0.2 0 0.2 1', keyTimes: '0;1' })
      n.appendChild(an)
      try { an.beginElement() } catch (e) {}
      setTimeout(function () { an.remove() }, 600)
    })
  })
}
/** Apply pushed data to one component (deferred while the user's focus is inside it). */
function liveApply(e, data) {
  var r = K.dataFor(e.getAttribute('data-from'), e.id, e.getAttribute('name'), data)
  if (!r.found) return
  var ae = d.activeElement
  if (ae && ae !== e && e.contains(ae)) {
    // Typing or dragging in it: apply when the focus leaves (the user's input is never cut off).
    e.__livePending = data
    if (!e.__liveWait) {
      e.__liveWait = true
      var later = function () {
        setTimeout(function () {
          if (e.contains(d.activeElement)) return
          e.removeEventListener('focusout', later)
          e.__liveWait = false
          var p = e.__livePending
          e.__livePending = null
          if (p) liveApply(e, p)
        }, 0)
      }
      e.addEventListener('focusout', later)
    }
    return
  }
  var p = K.plan(e.localName, r.value)
  if (!e.__src) e.__src = e.readSource()
  if (p.tab != null && e.localName === 'qf-tabs') {
    var tabs = e.__src.kids.filter(function (n) { return n.nodeType === 1 && n.hasAttribute('data-tab') })
    var at = typeof p.tab === 'number' ? p.tab : tabs.map(function (n) { return n.getAttribute('data-tab') }).indexOf(String(p.tab))
    if (at >= 0 && at < tabs.length) { e.__tab = at; e.qfRender() }
    return
  }
  var old = [].slice.call(e.querySelectorAll('svg'))
  e.__batch = true
  try {
    if (p.attrs) Object.keys(p.attrs).forEach(function (k) { var t = K.attrText(p.attrs[k]); if (t === null) e.removeAttribute(k); else if (e.getAttribute(k) !== t) e.setAttribute(k, t) })
  } finally { e.__batch = false }
  if (p.text != null) e.__src = { data: e.__src.data, kids: [d.createTextNode(p.text)] }
  if (p.hasData) { e.__err = null; e.__src = { data: K.mergeData(e.__src.data, p.data, hasOwn(r.value, '$data')), kids: e.__src.kids } }
  // A choice the new data no longer offers is dropped (saved as a draft); the rest stays.
  if (e.__in && p.hasData && !isLocked()) {
    var pr = K.pruneValue(e.localName, e.qfGet(), e.__src.data)
    if (pr.changed) e.qfSet(pr.value)
  }
  // Inner scroll positions (a wide table, a long column) survive the re-render.
  var scrolled = []
  ;[].forEach.call(e.querySelectorAll('[class*="qf-k-"]'), function (n, i) { if (n.scrollTop || n.scrollLeft) scrolled.push([n.className, i, n.scrollTop, n.scrollLeft]) })
  e.__live = true
  e.qfRender()
  e.__live = false
  if (scrolled.length) {
    var now = e.querySelectorAll('[class*="qf-k-"]')
    scrolled.forEach(function (x) { var n = now[x[1]]; if (n && n.className === x[0]) { n.scrollTop = x[2]; n.scrollLeft = x[3] } })
  }
  morph(old, e)
}
function liveAll(data) {
  var l = d.querySelectorAll('[data-qf-kit]'), i
  for (i = 0; i < l.length; i++) if (l[i].__on) try { liveApply(l[i], data) } catch (err) {}
}
addEventListener('qf:data', function (e) { liveAll(e.detail) })
