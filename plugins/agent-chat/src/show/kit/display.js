// ---- display: <qf-compare>, <qf-timeline>, <qf-tabs>, <qf-callout>, <qf-code>, <qf-diff> ----------

// Before / after: drag the divider (or focus it and use ←/→). Two children with data-before /
// data-after, or before="…" after="…" image URLs (data: URLs).
define('qf-compare', {
  render: function () {
    var self = this, kids = this.__src.kids, g = this.getAttribute.bind(this), pos = this.__pos != null ? this.__pos : 50
    var pick = function (attr) {
      for (var i = 0; i < kids.length; i++) if (kids[i].nodeType === 1 && kids[i].hasAttribute(attr)) return kids[i]
      if (g(attr.replace('data-', ''))) { var img = el('img'); img.src = g(attr.replace('data-', '')); img.alt = attr.replace('data-', ''); return img }
      return null
    }
    var a = pick('data-before'), b = pick('data-after')
    var box = el('div', 'qf-k-compare')
    var pa = el('div', 'qf-k-compare-pane qf-k-compare-a'), pb = el('div', 'qf-k-compare-pane qf-k-compare-b')
    if (a) pa.appendChild(a)
    if (b) pb.appendChild(b)
    box.appendChild(pa)
    box.appendChild(pb)
    var la = el('span', 'qf-k-compare-label qf-k-compare-la', g('before-label') || 'Before'), lb = el('span', 'qf-k-compare-label qf-k-compare-lb', g('after-label') || 'After')
    box.appendChild(la)
    box.appendChild(lb)
    var handle = el('div', 'qf-k-compare-h')
    handle.tabIndex = 0
    handle.setAttribute('role', 'slider')
    handle.setAttribute('aria-label', 'Divider between before and after')
    handle.setAttribute('aria-valuemin', '0')
    handle.setAttribute('aria-valuemax', '100')
    handle.appendChild(el('span', 'qf-k-compare-knob'))
    box.appendChild(handle)
    var set = function (p) {
      pos = self.__pos = Math.max(0, Math.min(100, p))
      pb.style.clipPath = 'inset(0 0 0 ' + pos + '%)'
      handle.style.left = pos + '%'
      handle.setAttribute('aria-valuenow', String(Math.round(pos)))
      la.style.opacity = pos < 12 ? '0' : '1'
      lb.style.opacity = pos > 88 ? '0' : '1'
    }
    set(pos)
    var drag = function (e) {
      var r = box.getBoundingClientRect()
      set(((e.clientX - r.left) / r.width) * 100)
    }
    box.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return
      e.preventDefault()
      box.setPointerCapture(e.pointerId)
      drag(e)
      handle.focus({ preventScroll: true })
      var mv = function (ev) { drag(ev) }
      var up = function () { box.removeEventListener('pointermove', mv); box.removeEventListener('pointerup', up) }
      box.addEventListener('pointermove', mv)
      box.addEventListener('pointerup', up)
    })
    handle.addEventListener('keydown', function (e) {
      var k = { ArrowLeft: -5, ArrowRight: 5, Home: -100, End: 100 }[e.key]
      if (k == null) return
      e.preventDefault()
      set(pos + k)
    })
    this.appendChild(box)
  },
}, ['before-label', 'after-label'])

// Milestones: [{date, title, desc, status: done | now | next | risk}].
define('qf-timeline', {
  render: function () {
    var raw = this.data, items = Array.isArray(raw) ? raw : raw && raw.items ? raw.items : []
    var ol = el('ol', 'qf-k-timeline' + (this.hasAttribute('compact') ? ' qf-k-timeline--compact' : ''))
    items.forEach(function (x) {
      var st = String(x.status || 'next').toLowerCase()
      var li = el('li', 'qf-k-tl qf-k-tl--' + (/^(done|now|next|risk)$/.test(st) ? st : 'next'))
      var dot = el('span', 'qf-k-tl-dot')
      dot.setAttribute('aria-hidden', 'true')
      li.appendChild(dot)
      var body = el('div', 'qf-k-tl-b')
      var top = el('div', 'qf-k-tl-top')
      if (x.date) top.appendChild(el('span', 'qf-k-tl-date', String(x.date)))
      var label = { done: 'Done', now: 'In progress', risk: 'At risk' }[st]
      if (label) top.appendChild(el('span', 'qf-k-tl-st', label))
      body.appendChild(top)
      body.appendChild(el('div', 'qf-k-tl-t', String(x.title || x.label || '')))
      if (x.desc || x.description) body.appendChild(el('div', 'qf-k-tl-d', String(x.desc || x.description)))
      li.appendChild(body)
      ol.appendChild(li)
    })
    this.appendChild(ol)
  },
}, ['compact'])

// Tabs: each child element with data-tab="Label" is a panel.
define('qf-tabs', {
  render: function () {
    var self = this, panels = this.__src.kids.filter(function (n) { return n.nodeType === 1 && n.hasAttribute('data-tab') })
    var bar = el('div', 'qf-k-tabbar'), id = 'qf-k-tabs-' + (this.__uid || (this.__uid = ++uid)), at = this.__tab || 0
    bar.setAttribute('role', 'tablist')
    var tabs = panels.map(function (p, i) {
      var t = btn('qf-k-tab', p.getAttribute('data-tab'))
      t.setAttribute('role', 'tab')
      t.id = id + '-t' + i
      t.setAttribute('aria-controls', id + '-p' + i)
      t.addEventListener('click', function () { show(i, true) })
      t.addEventListener('keydown', function (e) {
        var k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
        if (k) { e.preventDefault(); show((i + k + panels.length) % panels.length, true) }
        else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); show(e.key === 'Home' ? 0 : panels.length - 1, true) }
      })
      bar.appendChild(t)
      p.setAttribute('role', 'tabpanel')
      p.id = id + '-p' + i
      p.setAttribute('aria-labelledby', t.id)
      p.classList.add('qf-k-panel')
      return t
    })
    var ink = el('span', 'qf-k-tab-ink')
    bar.appendChild(ink)
    function show(i, focus) {
      at = self.__tab = i
      tabs.forEach(function (t, k) { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1 })
      panels.forEach(function (p, k) { p.hidden = k !== i })
      if (focus) tabs[i].focus()
      requestAnimationFrame(function () { ink.style.left = tabs[i].offsetLeft + 'px'; ink.style.width = tabs[i].offsetWidth + 'px' })
    }
    this.appendChild(bar)
    panels.forEach(function (p) { self.appendChild(p) })
    if (panels.length) show(Math.min(at, panels.length - 1))
  },
}, [])

// A note: type = info | tip | success | warn | danger; title="…"; the children are the body.
var CALLOUT = { info: 'i', tip: '★', success: '✓', warn: '!', warning: '!', danger: '×', error: '×' }
define('qf-callout', {
  render: function () {
    var type = (this.getAttribute('type') || 'info').toLowerCase()
    if (!CALLOUT[type]) type = 'info'
    this.setAttribute('data-type', type)
    var icon = el('span', 'qf-k-callout-i', CALLOUT[type])
    icon.setAttribute('aria-hidden', 'true')
    var body = el('div', 'qf-k-callout-b')
    // title="…" would also be a tooltip: it becomes the heading.
    if (this.getAttribute('title')) { this.__heading = this.getAttribute('title'); this.removeAttribute('title') }
    var heading = this.getAttribute('heading') || this.__heading
    if (heading) body.appendChild(el('div', 'qf-k-callout-t', heading))
    this.__src.kids.forEach(function (n) { body.appendChild(n) })
    this.appendChild(icon)
    this.appendChild(body)
    this.setAttribute('role', type === 'danger' || type === 'warn' ? 'alert' : 'note')
  },
}, ['type', 'heading'])

function copyText(text, done) {
  var ok = function () { done(true) }
  var fallback = function () {
    var t = el('textarea')
    t.value = text
    t.style.cssText = 'position:fixed;opacity:0;left:-9999px'
    d.body.appendChild(t)
    t.select()
    var r = false
    try { r = d.execCommand('copy') } catch (e) {}
    t.remove()
    done(r)
  }
  try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(ok, fallback) } catch (e) {}
  fallback()
}
function codeSource(e) {
  var s = e.__src.kids.filter(function (n) { return n.tagName === 'SCRIPT' && n.type !== 'application/json' })[0]
  var text = s ? s.textContent : e.__src.kids.map(function (n) { return n.textContent }).join('')
  return text.replace(/^\n+/, '').replace(/\s+$/, '')
}
// Code with a copy button: <qf-code lang="ts">…</qf-code> (escape < as &lt;, or put the code in a
// <script type="text/plain"> child); `lines` numbers the lines.
define('qf-code', {
  render: function () {
    var text = codeSource(this), lines = text.split('\n'), head = el('div', 'qf-k-code-h')
    head.appendChild(el('span', 'qf-k-code-lang', this.getAttribute('lang') || this.getAttribute('filename') || 'code'))
    var copy = btn('qf-k-chip qf-k-copy', 'Copy', 'Copy the code')
    copy.setAttribute('data-qf-keep', '')
    copy.addEventListener('click', function () {
      copyText(text, function (ok) {
        copy.textContent = ok ? '✓ Copied' : 'Select and copy'
        setTimeout(function () { copy.textContent = 'Copy' }, 1600)
      })
    })
    head.appendChild(copy)
    this.appendChild(head)
    var pre = el('pre', 'qf-k-code-b' + (this.hasAttribute('lines') ? ' qf-k-code--lines' : ''))
    var code = el('code')
    lines.forEach(function (l, i) {
      var row = el('span', 'qf-k-code-l')
      row.textContent = l + (i < lines.length - 1 ? '\n' : '')
      code.appendChild(row)
    })
    pre.appendChild(code)
    this.appendChild(pre)
  },
}, ['lang', 'lines', 'filename'])

// A line diff: {"before": "…", "after": "…"} (JSON child); filename="…".
define('qf-diff', {
  render: function () {
    var v = this.data || {}, rows = K.diff(v.before != null ? v.before : v.old, v.after != null ? v.after : v.new)
    var add = rows.filter(function (r) { return r.t === '+' }).length, del = rows.filter(function (r) { return r.t === '-' }).length
    var head = el('div', 'qf-k-code-h')
    head.appendChild(el('span', 'qf-k-code-lang', this.getAttribute('filename') || 'diff'))
    var stats = el('span', 'qf-k-diff-stats')
    stats.appendChild(el('span', 'qf-k-diff-add', '+' + add))
    stats.appendChild(el('span', 'qf-k-diff-del', '−' + del))
    head.appendChild(stats)
    this.appendChild(head)
    var ctx = num(this.getAttribute('context') || 3), keep = rows.map(function () { return false })
    rows.forEach(function (r, i) { if (r.t !== ' ') for (var k = Math.max(0, i - ctx); k <= Math.min(rows.length - 1, i + ctx); k++) keep[k] = true })
    if (!add && !del) keep = keep.map(function () { return true })
    var table = el('div', 'qf-k-diff'), skipped = 0
    var flush = function () {
      if (!skipped) return
      table.appendChild(el('div', 'qf-k-diff-gap', '⋯ ' + skipped + ' unchanged line' + (skipped > 1 ? 's' : '')))
      skipped = 0
    }
    rows.forEach(function (r, i) {
      if (!keep[i]) { skipped++; return }
      flush()
      var line = el('div', 'qf-k-diff-l' + (r.t === '+' ? ' qf-k-diff-l--add' : r.t === '-' ? ' qf-k-diff-l--del' : ''))
      line.appendChild(el('span', 'qf-k-diff-n', r.a == null ? '' : String(r.a)))
      line.appendChild(el('span', 'qf-k-diff-n', r.b == null ? '' : String(r.b)))
      line.appendChild(el('span', 'qf-k-diff-s', r.t === ' ' ? '' : r.t === '-' ? '−' : '+'))
      line.appendChild(el('span', 'qf-k-diff-t', r.text))
      table.appendChild(line)
    })
    flush()
    this.appendChild(table)
  },
}, ['filename', 'context'])

// qf.ui: helpers for pages that build the kit from script.
window.qf = window.qf || {}
window.qf.ui = {
  /** qf.ui.create('qf-bar-chart', {data, unit: 'ms', …}) → the element (append it yourself). */
  create: function (tag, o) {
    var e = d.createElement(tag)
    o = o || {}
    Object.keys(o).forEach(function (k) { if (k !== 'data' && o[k] != null && o[k] !== false) e.setAttribute(k, o[k] === true ? '' : String(o[k])) })
    if (o.data !== undefined) e.data = o.data
    return e
  },
  format: K.fmt,
}
