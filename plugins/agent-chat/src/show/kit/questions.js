// One question, the building block for asking: <qf-question name title desc type required>.
//   type="choice" (one option; default with options), "multi" (several), "text" (default without
//   options; `multiline`, `placeholder`, `maxlength`) or "scale" (`min` 1, `max` 5, `labels="Low|High"`
//   for the ends or one per point).
// Options: <qf-option value title desc icon>…preview…</qf-option> children, or JSON
// {"options": [{"value", "title", "desc", "icon", "preview"}]}. `icon` is an emoji or inline <svg>;
// a preview is HTML: what the option looks like. With previews the question shows one preview area
// that follows the option you point at or pick (preview="inline": each option shows its own).
// Value: the option's value (choice), an array (multi), text, or a number (scale).
function qfIcon(icon) {
  var s = el('span', 'qf-q-icon')
  s.setAttribute('aria-hidden', 'true')
  if (icon && icon.nodeType === 1) s.appendChild(icon)
  else if (/^\s*<svg[\s>]/i.test(icon)) s.innerHTML = icon
  else s.textContent = icon
  return s
}
function qfPreviewNode(p) {
  if (!p) return null
  if (p.nodeType === 1) { p.removeAttribute('data-qf-preview'); return p }
  var w = el('div')
  w.innerHTML = String(p)
  return w
}
define('qf-question', {
  render: function () {
    var self = this, g = this.getAttribute.bind(this), src = this.__src || { kids: [] }
    if (!this.__opts || this.__optsFor !== src) { this.__opts = K.qOptions(this.data, src.kids); this.__optsFor = src }
    var opts = this.__opts, type = K.qType(g('type'), opts.length), multi = type === 'multi'
    this.setAttribute('data-qf-type', type)
    var dflt = type === 'multi' ? null : g('value') != null ? (type === 'scale' ? num(g('value')) : g('value')) : null
    if (this.__in && this.qfGet() === null && dflt !== null && dflt !== '') this.__in.value = JSON.stringify(dflt)
    var wrap = el('div', 'qf-q'), id = 'qf-q-' + ++uid
    var head = el('div', 'qf-q-head')
    if (g('title')) { var t = el('div', 'qf-q-title', g('title')); t.id = id; if (this.hasAttribute('required')) t.setAttribute('data-qf-req', ''); head.appendChild(t) }
    if (g('desc')) head.appendChild(el('div', 'qf-q-desc', g('desc')))
    if (head.firstChild) wrap.appendChild(head)
    if (type === 'text') {
      var multiline = this.hasAttribute('multiline') || num(g('rows')) > 1
      var f = el(multiline ? 'textarea' : 'input', 'qf-q-text')
      if (!multiline) f.type = 'text'
      else f.rows = num(g('rows')) || 3
      f.placeholder = g('placeholder') || ''
      if (g('maxlength')) f.maxLength = num(g('maxlength'))
      f.value = current(this, g('value') || '') || ''
      if (g('title')) f.setAttribute('aria-labelledby', id)
      f.addEventListener('input', function (e) { e.stopPropagation(); self.qfSet(f.value) })
      f.addEventListener('change', function (e) { e.stopPropagation() })
      wrap.appendChild(f)
      this.appendChild(wrap)
      return
    }
    if (type === 'scale') {
      var min = g('min') != null ? num(g('min')) : 1, max = g('max') != null ? num(g('max')) : 5
      if (max - min > 20) max = min + 20
      var labels = (g('labels') || '').split('|').map(function (s) { return s.trim() })
      var v = current(this, g('value') != null ? num(g('value')) : null)
      var row = el('div', 'qf-q-scale')
      row.setAttribute('role', 'radiogroup')
      if (g('title')) row.setAttribute('aria-labelledby', id)
      var pts = []
      for (var n = min; n <= max; n++) (function (n) {
        var b = btn('qf-q-pt' + (v === n ? ' qf-q-on' : ''), String(n))
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-checked', String(v === n))
        var full = labels.length === max - min + 1 ? labels[n - min] : ''
        if (full) b.title = full
        b.tabIndex = (v == null ? n === min : v === n) ? 0 : -1
        b.addEventListener('click', function () { if (isLocked()) return; self.qfSet(n); self.qfRender(); self.querySelector('.qf-q-pt[aria-checked=true]').focus() })
        pts.push(b)
        row.appendChild(b)
      })(n)
      roving(pts, true)
      wrap.appendChild(row)
      var ends = el('div', 'qf-q-scale-ends')
      if (labels.length === 2 || (labels.length && labels.length !== max - min + 1)) { ends.appendChild(el('span', null, labels[0])); ends.appendChild(el('span', null, labels[labels.length - 1])) }
      else if (labels.length === max - min + 1 && v != null) ends.appendChild(el('span', 'qf-q-scale-pick', labels[v - min]))
      if (ends.firstChild) wrap.appendChild(ends)
      this.__scale = { min: min, max: max, labels: labels.length === max - min + 1 ? labels : null }
      this.appendChild(wrap)
      return
    }
    var val = current(this, multi ? [] : g('value') || null)
    if (multi && !Array.isArray(val)) val = val == null ? [] : [val]
    var hasPreview = opts.some(function (o) { return !!o.preview }), inline = g('preview') === 'inline', shared = hasPreview && !inline && g('preview') !== 'none'
    var hasIcon = opts.some(function (o) { return !!o.icon }), hasDesc = opts.some(function (o) { return !!o.desc })
    var layout = g('layout') || (shared ? 'list' : hasIcon && !hasDesc && !inline ? 'tiles' : 'cards')
    var body = el('div', 'qf-q-body' + (shared ? ' qf-q-body--preview' : ''))
    var list = el('div', 'qf-q-opts qf-q-opts--' + layout)
    list.setAttribute('role', multi ? 'group' : 'radiogroup')
    if (g('title')) list.setAttribute('aria-labelledby', id)
    if (g('columns')) list.style.setProperty('--qf-q-cols', String(Math.max(1, Math.min(6, num(g('columns'))))))
    var stage = null, cap = null, hover = null, buttons = []
    var isOn = function (o) { return multi ? val.indexOf(o.value) >= 0 : val === o.value }
    opts.forEach(function (o, i) {
      var on = isOn(o)
      var b = btn('qf-q-opt' + (on ? ' qf-q-on' : '') + (o.recommended ? ' qf-q-rec' : ''), null)
      b.setAttribute('role', multi ? 'checkbox' : 'radio')
      b.setAttribute('aria-checked', String(on))
      if (o.icon) b.appendChild(qfIcon(o.icon))
      var txt = el('span', 'qf-q-opt-txt')
      txt.appendChild(el('span', 'qf-q-opt-t', o.title))
      if (o.recommended) txt.appendChild(el('span', 'qf-q-badge', 'Recommended'))
      if (o.desc) txt.appendChild(el('span', 'qf-q-opt-d', o.desc))
      b.appendChild(txt)
      b.appendChild(el('span', 'qf-q-mark'))
      if (inline && o.preview) {
        var pv = el('span', 'qf-q-opt-pv')
        pv.appendChild(qfPreviewNode(o.preview))
        b.appendChild(pv)
      }
      b.addEventListener('click', function () {
        if (isLocked()) return
        var nv, now = current(self, multi ? [] : null)
        if (multi) { nv = Array.isArray(now) ? now.slice() : []; var at = nv.indexOf(o.value); if (at >= 0) nv.splice(at, 1); else nv.push(o.value) }
        else nv = now === o.value && !self.hasAttribute('required') ? null : o.value
        self.qfSet(nv)
        self.qfRender()
        var again = self.querySelectorAll('.qf-q-opt')[i]
        if (again) again.focus()
      })
      if (shared) {
        b.addEventListener('pointerenter', function () { hover = o; paintPreview() })
        b.addEventListener('pointerleave', function () { if (hover === o) { hover = null; paintPreview() } })
        b.addEventListener('focus', function () { if (b.matches(':focus-visible')) { hover = o; paintPreview() } })
        b.addEventListener('blur', function () { if (hover === o) { hover = null; paintPreview() } })
      }
      buttons.push(b)
      list.appendChild(b)
    })
    roving(buttons, !multi)
    body.appendChild(list)
    if (shared) {
      var pane = el('div', 'qf-q-preview')
      cap = el('div', 'qf-q-preview-cap')
      stage = el('div', 'qf-q-preview-stage')
      stage.setAttribute('aria-live', 'polite')
      pane.appendChild(cap)
      pane.appendChild(stage)
      body.appendChild(pane)
      opts.forEach(function (o) { if (o.preview) { o.__node = o.__node || qfPreviewNode(o.preview); o.__node.classList.add('qf-q-pv') } })
    }
    function paintPreview() {
      var pick = hover || opts.filter(isOn)[0] || opts.filter(function (o) { return o.preview })[0]
      if (!pick || !stage) return
      if (stage.firstChild !== pick.__node) { stage.textContent = ''; if (pick.__node) stage.appendChild(pick.__node) }
      if (!pick.__node) stage.appendChild(el('div', 'qf-k-empty', 'No preview for this option.'))
      cap.textContent = (hover && !isOn(hover) ? 'Preview · ' : isOn(pick) ? 'Your pick · ' : 'Preview · ') + pick.title
    }
    paintPreview()
    wrap.appendChild(body)
    this.appendChild(wrap)
  },
  /** The answer in words (the step-by-step review); works before the first render too. */
  qfSummary: function () {
    if (!this.__src) this.__src = this.readSource()
    if (!this.__opts || this.__optsFor !== this.__src) { this.__opts = K.qOptions(this.data, this.__src.kids); this.__optsFor = this.__src }
    var g = this.getAttribute.bind(this), type = K.qType(g('type'), this.__opts.length), scale = null
    if (type === 'scale') {
      var min = g('min') != null ? num(g('min')) : 1, max = g('max') != null ? num(g('max')) : 5
      var labels = (g('labels') || '').split('|').map(function (x) { return x.trim() })
      scale = { min: min, max: max, labels: labels.length === max - min + 1 ? labels : null }
    }
    return K.qWords(type, this.__opts, this.value, scale)
  },
}, ['type', 'title', 'desc', 'layout', 'preview', 'columns', 'min', 'max', 'labels'])
/** Arrow keys move between `items` (one tab stop); `select`: moving also picks (radio behaviour). */
function roving(items, select) {
  var cur = items.findIndex(function (b) { return b.getAttribute('aria-checked') === 'true' })
  items.forEach(function (b, i) {
    b.tabIndex = i === (cur < 0 ? 0 : cur) ? 0 : -1
    b.addEventListener('keydown', function (e) {
      var k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -1e9, End: 1e9 }[e.key]
      if (!k) return
      e.preventDefault()
      var n = Math.max(0, Math.min(items.length - 1, i + k))
      if (select && !isLocked()) items[n].click()
      else items[n].focus()
    })
  })
}
