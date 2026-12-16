// ---- charts: <qf-bar-chart>, <qf-line-chart>, <qf-donut>, <qf-sparkline>, <qf-stat> -------------
// Marks follow one spec: bars at most 24px thick with a 4px rounded data end (square at the
// baseline), 2px surface gaps between stacked segments, 2px lines, end dots r=4 with a surface
// ring, area washes at ~10%, hairline solid gridlines. A legend for 2+ named series, direct end
// labels for up to 4 lines (when they do not collide), a hover / focus tooltip (values lead) and a
// Table toggle on every chart.
function tip(host) {
  var t = el('div', 'qf-k-tip')
  t.setAttribute('role', 'status')
  t.hidden = true
  host.appendChild(t)
  return {
    show: function (title, rows, x, y) {
      t.textContent = ''
      if (title) t.appendChild(el('div', 'qf-k-tip-h', title))
      rows.forEach(function (r) {
        var row = el('div', 'qf-k-tip-r')
        var k = el('span', 'qf-k-key' + (r.box ? ' qf-k-key--box' : ''))
        k.style.background = r.color
        if (r.color === 'transparent') k.style.visibility = 'hidden'
        row.appendChild(k)
        row.appendChild(el('b', null, r.value))
        if (r.name) row.appendChild(el('span', 'qf-k-tip-n', r.name))
        t.appendChild(row)
      })
      t.hidden = false
      var hw = host.clientWidth, tw = t.offsetWidth, th = t.offsetHeight
      var left = x + 16 + tw > hw ? x - 16 - tw : x + 16
      t.style.left = Math.max(0, Math.min(hw - tw, left)) + 'px'
      t.style.top = Math.max(0, y - th / 2) + 'px'
    },
    hide: function () { t.hidden = true },
  }
}
function legend(series, kind) {
  var l = el('div', 'qf-k-legend')
  series.forEach(function (s, i) {
    if (!s.name) return
    var it = el('span', 'qf-k-legend-i')
    var k = el('span', 'qf-k-key' + (kind === 'line' ? '' : ' qf-k-key--box'))
    k.style.background = color(i)
    it.appendChild(k)
    it.appendChild(d.createTextNode(s.name))
    l.appendChild(it)
  })
  return l
}
function chartFrame(host) {
  host.classList.add('qf-k-chart')
  var title = host.getAttribute('title') || host.getAttribute('caption')
  if (host.getAttribute('title')) { host.setAttribute('data-title', host.getAttribute('title')); host.removeAttribute('title') }
  title = title || host.getAttribute('data-title')
  var head = el('div', 'qf-k-chart-head')
  var tt = el('div', 'qf-k-chart-titles')
  if (title) tt.appendChild(el('div', 'qf-k-title', title))
  if (host.getAttribute('subtitle')) tt.appendChild(el('div', 'qf-k-sub', host.getAttribute('subtitle')))
  head.appendChild(tt)
  host.appendChild(head)
  var plot = el('div', 'qf-k-plot')
  host.appendChild(plot)
  return { head: head, plot: plot, title: title || '' }
}
function tableToggle(host, fr, data, f) {
  var b = btn('qf-k-chip', 'Table', 'Show the data as a table')
  b.setAttribute('aria-pressed', 'false')
  var tbl = null
  b.onclick = function () {
    var on = b.getAttribute('aria-pressed') !== 'true'
    b.setAttribute('aria-pressed', String(on))
    if (!tbl) {
      tbl = el('div', 'qf-k-tablewrap')
      var t = el('table', 'qf-k-datatable'), tr = el('tr'), thead = el('thead'), tb = el('tbody')
      tr.appendChild(el('th', null, ''))
      data.series.forEach(function (s) { tr.appendChild(el('th', 'qf-k-num', s.name || 'Value')) })
      thead.appendChild(tr)
      t.appendChild(thead)
      data.labels.forEach(function (lb, i) {
        var r = el('tr')
        r.appendChild(el('th', null, lb))
        data.series.forEach(function (s) { r.appendChild(el('td', 'qf-k-num', f(s.values[i] || 0))) })
        tb.appendChild(r)
      })
      t.appendChild(tb)
      tbl.appendChild(t)
      host.appendChild(tbl)
    }
    tbl.hidden = !on
    fr.plot.hidden = on
  }
  var tools = el('div', 'qf-k-chart-tools')
  tools.appendChild(b)
  fr.head.appendChild(tools)
}
function hasNames(s) { return s.length > 1 && s.some(function (x) { return x.name }) }
function niceAxis(min, max) { var t = K.ticks(min, max, 5); return { t: t, lo: t[0], hi: t[t.length - 1] } }
function plotWidth(host, fr) { return Math.max(240, Math.floor(fr.plot.clientWidth || host.clientWidth || 480)) }
/** A bar from its baseline side, the data end rounded (end: top | bottom | right | left). */
function barPath(x, y, w, h, r, end) {
  var v = end === 'top' || end === 'bottom'
  r = Math.max(0, Math.min(r, (v ? w : h) / 2, v ? h : w))
  var q = function (a, b, c, e) { return 'Q' + a + ',' + b + ' ' + c + ',' + e }
  if (end === 'top') return 'M' + x + ',' + (y + h) + 'V' + (y + r) + q(x, y, x + r, y) + 'H' + (x + w - r) + q(x + w, y, x + w, y + r) + 'V' + (y + h) + 'Z'
  if (end === 'bottom') return 'M' + x + ',' + y + 'V' + (y + h - r) + q(x, y + h, x + r, y + h) + 'H' + (x + w - r) + q(x + w, y + h, x + w, y + h - r) + 'V' + y + 'Z'
  if (end === 'right') return 'M' + x + ',' + y + 'H' + (x + w - r) + q(x + w, y, x + w, y + r) + 'V' + (y + h - r) + q(x + w, y + h, x + w - r, y + h) + 'H' + x + 'Z'
  return 'M' + (x + w) + ',' + y + 'H' + (x + r) + q(x, y, x, y + r) + 'V' + (y + h - r) + q(x, y + h, x + r, y + h) + 'H' + (x + w) + 'Z'
}
function svgText(parent, x, y, text, cls, a) {
  var t = sv('text', { x: x, y: y, class: cls })
  for (var k in a) t.setAttribute(k, a[k])
  t.textContent = text
  parent.appendChild(t)
  return t
}

define('qf-bar-chart', {
  resizes: true,
  render: function () {
    var data = K.series(this.data), f = fmtOf(this), stacked = this.hasAttribute('stacked'), hz = this.hasAttribute('horizontal')
    var fr = chartFrame(this)
    if (!data.labels.length) { fr.plot.appendChild(el('div', 'qf-k-empty', 'No data')); return }
    var S = data.series, n = data.labels.length, ns = S.length, i, j
    if (hasNames(S)) fr.head.appendChild(legend(S, 'bar'))
    tableToggle(this, fr, data, f)
    var lo = 0, hi = 0
    for (i = 0; i < n; i++) {
      var pos = 0, neg = 0
      for (j = 0; j < ns; j++) {
        var v = S[j].values[i] || 0
        if (stacked) { if (v >= 0) pos += v; else neg += v }
        else { hi = Math.max(hi, v); lo = Math.min(lo, v) }
      }
      if (stacked) { hi = Math.max(hi, pos); lo = Math.min(lo, neg) }
    }
    var ax = niceAxis(lo, hi), W = plotWidth(this, fr), labelW = 0, tickW = 0
    for (i = 0; i < n; i++) labelW = Math.max(labelW, textW(data.labels[i].slice(0, 28), 12))
    ax.t.forEach(function (t) { tickW = Math.max(tickW, textW(f(t), 11)) })
    var valueLabels = !stacked && ns === 1 && n <= 16, H, pl, pr = 8, pt = 8, pb, band, scale, plotW, plotH, rot = false
    if (!hz) {
      pl = tickW + 12
      rot = labelW + 6 > (W - pl - pr) / n
      pb = rot ? Math.min(96, labelW * 0.7 + 18) : 26
      pt = valueLabels ? 20 : 10
      plotH = Math.max(150, Math.min(300, Math.round(W * 0.36)))
      H = pt + plotH + pb
      plotW = W - pl - pr
      band = plotW / n
      scale = function (v) { return pt + plotH - ((v - ax.lo) / (ax.hi - ax.lo)) * plotH }
    } else {
      pl = Math.min(W * 0.38, labelW + 14)
      pr = valueLabels ? Math.max(30, tickW + 14) : 16
      pb = 24
      band = Math.max(28, Math.min(44, 16 + 14 * (stacked ? 1 : ns)))
      plotH = band * n
      H = pt + plotH + pb
      plotW = W - pl - pr
      scale = function (v) { return pl + ((v - ax.lo) / (ax.hi - ax.lo)) * plotW }
    }
    var svg = sv('svg', { width: W, height: H, class: 'qf-k-svg', role: 'img', 'aria-label': (fr.title || 'Bar chart') + ': ' + data.labels.join(', ') })
    ax.t.forEach(function (t) {
      var p = scale(t)
      if (!hz) {
        svg.appendChild(sv('line', { x1: pl, x2: W - pr, y1: p, y2: p, class: t === 0 ? 'qf-k-base' : 'qf-k-grid' }))
        svgText(svg, pl - 8, p, f(t), 'qf-k-tick', { 'text-anchor': 'end', 'dominant-baseline': 'middle' })
      } else {
        svg.appendChild(sv('line', { y1: pt, y2: pt + plotH, x1: p, x2: p, class: t === 0 ? 'qf-k-base' : 'qf-k-grid' }))
        svgText(svg, p, pt + plotH + 16, f(t), 'qf-k-tick', { 'text-anchor': 'middle' })
      }
    })
    var marks = sv('g', {}), hits = sv('g', {}), tp = tip(fr.plot)
    svg.appendChild(marks)
    for (i = 0; i < n; i++) (function (i) {
      var b0 = (hz ? pt : pl) + band * i, g = sv('g', { class: 'qf-k-band' })
      var bw = stacked ? Math.min(24, band * 0.62) : Math.max(3, Math.min(24, (band * 0.72 - 2 * (ns - 1)) / ns))
      var groupW = stacked ? bw : bw * ns + 2 * (ns - 1), off = b0 + (band - groupW) / 2
      var accP = 0, accN = 0, segs = [], lastP = -1, lastN = -1
      for (j = 0; j < ns; j++) {
        var val = S[j].values[i] || 0
        if (stacked) { var from = val >= 0 ? accP : accN; if (val >= 0) accP += val; else accN += val; segs.push({ j: j, a: from, b: from + val, o: off }) }
        else segs.push({ j: j, a: 0, b: val, o: off + j * (bw + 2) })
      }
      segs.forEach(function (s, k) { if (s.b > s.a) lastP = k; else if (s.b < s.a) lastN = k })
      segs.forEach(function (s, k) {
        if (s.a === s.b) return
        var p1 = scale(s.a), p2 = scale(s.b), up = s.b > s.a, outer = k === (up ? lastP : lastN)
        var r = !stacked || outer ? 4 : 0, gap = stacked && !outer ? 2 : 0, path
        if (!hz) {
          var top = Math.min(p1, p2), h = Math.abs(p2 - p1)
          if (up) { top += gap; h -= gap } else h -= gap
          path = barPath(s.o, top, bw, Math.max(0, h), r, up ? 'top' : 'bottom')
        } else {
          var left = Math.min(p1, p2), w = Math.abs(p2 - p1)
          if (up) w -= gap
          else { left += gap; w -= gap }
          path = barPath(left, s.o, Math.max(0, w), bw, r, up ? 'right' : 'left')
        }
        var pth = sv('path', { d: path, class: 'qf-k-bar' })
        pth.style.fill = color(s.j)
        g.appendChild(pth)
        if (valueLabels) {
          if (!hz) svgText(g, s.o + bw / 2, up ? p2 - 6 : p2 + 14, f(s.b), 'qf-k-val', { 'text-anchor': 'middle' })
          else svgText(g, up ? p2 + 6 : p2 - 6, s.o + bw / 2, f(s.b), 'qf-k-val', { 'text-anchor': up ? 'start' : 'end', 'dominant-baseline': 'middle' })
        }
      })
      marks.appendChild(g)
      var lab = data.labels[i], short = lab.length > 28 ? lab.slice(0, 27) + '…' : lab
      if (!hz) {
        var cx = b0 + band / 2
        if (rot) svgText(svg, 0, 0, short, 'qf-k-cat', { 'text-anchor': 'end', transform: 'translate(' + cx + ',' + (pt + plotH + 12) + ') rotate(-40)' })
        else svgText(svg, cx, pt + plotH + 17, short, 'qf-k-cat', { 'text-anchor': 'middle' })
      } else svgText(svg, pl - 10, b0 + band / 2, short, 'qf-k-cat', { 'text-anchor': 'end', 'dominant-baseline': 'middle' })
      var hit = hz ? sv('rect', { x: 0, y: b0, width: W, height: band, class: 'qf-k-hit', tabindex: 0 }) : sv('rect', { x: b0, y: 0, width: band, height: pt + plotH, class: 'qf-k-hit', tabindex: 0 })
      hit.setAttribute('aria-label', lab + ': ' + S.map(function (s) { return (s.name ? s.name + ' ' : '') + f(s.values[i] || 0) }).join(', '))
      var show = function (x, y) {
        g.classList.add('qf-k-on')
        var rows = S.map(function (s, j) { return { color: color(j), value: f(s.values[i] || 0), name: s.name, box: true } })
        if (stacked && ns > 1) rows.push({ color: 'transparent', value: f(S.reduce(function (m, s) { return m + (s.values[i] || 0) }, 0)), name: 'Total' })
        tp.show(lab, rows, x, y)
      }
      var hide = function () { g.classList.remove('qf-k-on'); tp.hide() }
      hit.addEventListener('pointermove', function (e) { var r = svg.getBoundingClientRect(); show(e.clientX - r.left, e.clientY - r.top) })
      hit.addEventListener('pointerleave', hide)
      hit.addEventListener('focus', function () { show(hz ? pl + plotW / 2 : b0 + band / 2, hz ? b0 + band / 2 : pt + plotH / 2) })
      hit.addEventListener('blur', hide)
      hits.appendChild(hit)
    })(i)
    svg.appendChild(hits)
    fr.plot.appendChild(svg)
  },
}, ['stacked', 'horizontal', 'unit', 'prefix', 'subtitle'])

define('qf-line-chart', {
  resizes: true,
  render: function () {
    var data = K.series(this.data), f = fmtOf(this), area = this.hasAttribute('area'), fr = chartFrame(this)
    var S = data.series, n = data.labels.length, ns = S.length
    if (!n) { fr.plot.appendChild(el('div', 'qf-k-empty', 'No data')); return }
    if (hasNames(S)) fr.head.appendChild(legend(S, 'line'))
    tableToggle(this, fr, data, f)
    var lo = Infinity, hi = -Infinity
    S.forEach(function (s) { s.values.forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v) }) })
    if (area || this.hasAttribute('zero') || (lo > 0 && lo < hi * 0.5)) lo = Math.min(0, lo)
    var ax = niceAxis(lo, hi), W = plotWidth(this, fr), tickW = 0
    ax.t.forEach(function (t) { tickW = Math.max(tickW, textW(f(t), 11)) })
    var plotH = Math.max(150, Math.min(290, Math.round(W * 0.34))), pt = 12, pb = 26, H = pt + plotH + pb, pl = tickW + 12
    var yOf = function (v) { return pt + plotH - ((v - ax.lo) / (ax.hi - ax.lo)) * plotH }
    var ends = [], endW = 0
    if (ns <= 4 && S.some(function (s) { return s.name })) {
      S.forEach(function (s, j) { if (s.name) ends.push({ j: j, y: yOf(s.values[n - 1] || 0), name: s.name }) })
      ends.sort(function (a, b) { return a.y - b.y })
      if (ends.some(function (e, k) { return k && e.y - ends[k - 1].y < 15 })) ends = []
      ends.forEach(function (e) { endW = Math.max(endW, textW(e.name, 12, 500)) })
      if (endW > W * 0.28) ends = []
    }
    var pr = ends.length ? endW + 18 : 14, plotW = W - pl - pr
    var xOf = function (k) { return pl + (n === 1 ? plotW / 2 : (k / (n - 1)) * plotW) }
    var svg = sv('svg', { width: W, height: H, class: 'qf-k-svg', role: 'img', 'aria-label': (fr.title || 'Line chart') + ', ' + n + ' points' })
    var base = yOf(Math.max(ax.lo, Math.min(0, ax.hi)))
    ax.t.forEach(function (t) {
      var p = yOf(t)
      if (Math.abs(p - base) > 0.5) svg.appendChild(sv('line', { x1: pl, x2: pl + plotW, y1: p, y2: p, class: 'qf-k-grid' }))
      svgText(svg, pl - 8, p, f(t), 'qf-k-tick', { 'text-anchor': 'end', 'dominant-baseline': 'middle' })
    })
    svg.appendChild(sv('line', { x1: pl, x2: pl + plotW, y1: base, y2: base, class: 'qf-k-base' }))
    var longest = 0
    data.labels.forEach(function (l) { longest = Math.max(longest, textW(l, 11)) })
    var every = Math.max(1, Math.ceil((n * (longest + 16)) / plotW))
    for (var i = 0; i < n; i += every) svgText(svg, xOf(i), H - 7, data.labels[i], 'qf-k-tick', { 'text-anchor': n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle' })
    S.forEach(function (s, j) {
      var dd = ''
      for (var k = 0; k < n; k++) dd += (k ? 'L' : 'M') + xOf(k).toFixed(1) + ',' + yOf(s.values[k] || 0).toFixed(1)
      if (area) {
        var a = sv('path', { d: dd + 'L' + xOf(n - 1).toFixed(1) + ',' + base + 'L' + xOf(0).toFixed(1) + ',' + base + 'Z', class: 'qf-k-area' })
        a.style.fill = color(j)
        svg.appendChild(a)
      }
      var p = sv('path', { d: dd, class: 'qf-k-line' })
      p.style.stroke = color(j)
      svg.appendChild(p)
    })
    S.forEach(function (s, j) {
      var dot = sv('circle', { cx: xOf(n - 1), cy: yOf(s.values[n - 1] || 0), r: 4, class: 'qf-k-dot' })
      dot.style.fill = color(j)
      svg.appendChild(dot)
    })
    ends.forEach(function (e) { svgText(svg, pl + plotW + 10, e.y, e.name, 'qf-k-end', { 'dominant-baseline': 'middle' }) })
    var cross = sv('line', { y1: pt, y2: pt + plotH, class: 'qf-k-cross', visibility: 'hidden' }), dots = []
    svg.appendChild(cross)
    S.forEach(function (s, j) { var c = sv('circle', { r: 4, class: 'qf-k-dot', visibility: 'hidden' }); c.style.fill = color(j); svg.appendChild(c); dots.push(c) })
    var hit = sv('rect', { x: pl - 8, y: 0, width: plotW + 16, height: pt + plotH, class: 'qf-k-hit', tabindex: 0, 'aria-label': (fr.title || 'Line chart') + ': use the arrow keys to read the values' })
    svg.appendChild(hit)
    fr.plot.appendChild(svg)
    var tp = tip(fr.plot), cur = -1
    var at = function (k) {
      cur = k
      var x = xOf(k)
      cross.setAttribute('x1', x)
      cross.setAttribute('x2', x)
      cross.setAttribute('visibility', 'visible')
      dots.forEach(function (c, j) { c.setAttribute('cx', x); c.setAttribute('cy', yOf(S[j].values[k] || 0)); c.setAttribute('visibility', 'visible') })
      var rows = S.map(function (s, j) { return { color: color(j), value: f(s.values[k] || 0), name: s.name, v: s.values[k] || 0 } })
      rows.sort(function (a, b) { return b.v - a.v })
      tp.show(data.labels[k], rows, x, pt + plotH / 3)
    }
    var off = function () { cur = -1; cross.setAttribute('visibility', 'hidden'); dots.forEach(function (c) { c.setAttribute('visibility', 'hidden') }); tp.hide() }
    hit.addEventListener('pointermove', function (e) {
      var r = svg.getBoundingClientRect()
      at(Math.max(0, Math.min(n - 1, Math.round(n === 1 ? 0 : ((e.clientX - r.left - pl) / plotW) * (n - 1)))))
    })
    hit.addEventListener('pointerleave', off)
    hit.addEventListener('blur', off)
    hit.addEventListener('focus', function () { at(cur < 0 ? n - 1 : cur) })
    hit.addEventListener('keydown', function (e) {
      var k = cur < 0 ? n - 1 : cur
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); at(Math.max(0, Math.min(n - 1, k + (e.key === 'ArrowLeft' ? -1 : 1)))) }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); at(e.key === 'Home' ? 0 : n - 1) }
    })
  },
}, ['area', 'unit', 'prefix', 'zero', 'subtitle'])

define('qf-donut', {
  resizes: true,
  render: function () {
    var data = K.series(this.data), f = fmtOf(this), s = data.series[0] || { values: [] }, fr = chartFrame(this)
    var parts = data.labels.map(function (l, i) { return { label: l, value: Math.max(0, s.values[i] || 0), i: i } }).filter(function (p) { return p.value > 0 })
    if (parts.length > 8) {
      var rest = parts.slice(7).reduce(function (m, p) { return m + p.value }, 0)
      parts = parts.slice(0, 7).concat([{ label: 'Other', value: rest, other: true }])
    }
    var total = parts.reduce(function (m, p) { return m + p.value }, 0)
    if (!total) { fr.plot.appendChild(el('div', 'qf-k-empty', 'No data')); return }
    var wrap = el('div', 'qf-k-donut'), size = 176, R = size / 2 - 2, r0 = R - 24, c = size / 2
    var svg = sv('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, class: 'qf-k-svg qf-k-donut-svg', role: 'img', 'aria-label': (fr.title ? fr.title + ': ' : '') + parts.map(function (p) { return p.label + ' ' + f(p.value) }).join(', ') })
    var a0 = -Math.PI / 2, tp = tip(fr.plot), leg = el('div', 'qf-k-donut-legend')
    var pt = function (a, rad) { return (c + rad * Math.cos(a)).toFixed(2) + ',' + (c + rad * Math.sin(a)).toFixed(2) }
    parts.forEach(function (p, i) {
      var frac = p.value / total, a1 = a0 + frac * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0, dd
      if (frac > 0.9999) dd = 'M' + pt(-Math.PI / 2, R) + 'A' + R + ',' + R + ' 0 1 1 ' + pt(Math.PI * 1.5 - 1e-4, R) + 'L' + pt(Math.PI * 1.5 - 1e-4, r0) + 'A' + r0 + ',' + r0 + ' 0 1 0 ' + pt(-Math.PI / 2, r0) + 'Z'
      else dd = 'M' + pt(a0, R) + 'A' + R + ',' + R + ' 0 ' + large + ' 1 ' + pt(a1, R) + 'L' + pt(a1, r0) + 'A' + r0 + ',' + r0 + ' 0 ' + large + ' 0 ' + pt(a0, r0) + 'Z'
      var fill = p.other ? 'var(--qf-muted)' : color(i), pct = Math.round(frac * 1000) / 10 + '%'
      var path = sv('path', { d: dd, class: 'qf-k-arc', tabindex: 0, 'aria-label': p.label + ': ' + f(p.value) + ' (' + pct + ')' })
      path.style.fill = fill
      svg.appendChild(path)
      var li = el('div', 'qf-k-donut-li'), k = el('span', 'qf-k-key qf-k-key--box')
      k.style.background = fill
      li.appendChild(k)
      li.appendChild(el('span', 'qf-k-donut-n', p.label))
      li.appendChild(el('b', 'qf-k-num', f(p.value)))
      li.appendChild(el('span', 'qf-k-donut-p qf-k-num', pct))
      leg.appendChild(li)
      var on = function (x, y) {
        wrap.classList.add('qf-k-hovering')
        path.classList.add('qf-k-on')
        li.classList.add('qf-k-on')
        if (x != null) tp.show(p.label, [{ color: fill, value: f(p.value), name: pct, box: true }], x, y)
      }
      var off = function () { wrap.classList.remove('qf-k-hovering'); path.classList.remove('qf-k-on'); li.classList.remove('qf-k-on'); tp.hide() }
      path.addEventListener('pointermove', function (e) { var r = fr.plot.getBoundingClientRect(); on(e.clientX - r.left, e.clientY - r.top) })
      path.addEventListener('pointerleave', off)
      path.addEventListener('focus', function () { on(size, size / 2) })
      path.addEventListener('blur', off)
      li.addEventListener('pointerenter', function () { on() })
      li.addEventListener('pointerleave', off)
      a0 = a1
    })
    svgText(svg, c, c - 2, this.getAttribute('center') || f(total), 'qf-k-donut-total', { 'text-anchor': 'middle' })
    svgText(svg, c, c + 17, this.getAttribute('center-label') || 'Total', 'qf-k-tick', { 'text-anchor': 'middle' })
    wrap.appendChild(svg)
    wrap.appendChild(leg)
    fr.plot.appendChild(wrap)
    tableToggle(this, fr, { labels: parts.map(function (p) { return p.label }), series: [{ name: 'Value', values: parts.map(function (p) { return p.value }) }] }, f)
  },
}, ['unit', 'prefix', 'center', 'center-label', 'subtitle'])

function sparkSvg(vals, w, h, area, accent) {
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), n = vals.length
  if (lo === hi) { lo -= 1; hi += 1 }
  var x = function (k) { return 2 + (n === 1 ? (w - 6) / 2 : (k / (n - 1)) * (w - 8)) }
  var y = function (v) { return 4 + (h - 8) - ((v - lo) / (hi - lo)) * (h - 8) }
  var s = sv('svg', { width: w, height: h, class: 'qf-k-spark-svg', 'aria-hidden': 'true' }), dd = ''
  vals.forEach(function (v, k) { dd += (k ? 'L' : 'M') + x(k).toFixed(1) + ',' + y(v).toFixed(1) })
  if (area) s.appendChild(sv('path', { d: dd + 'L' + x(n - 1).toFixed(1) + ',' + h + 'L' + x(0).toFixed(1) + ',' + h + 'Z', class: 'qf-k-spark-area' }))
  s.appendChild(sv('path', { d: dd, class: 'qf-k-spark-line' }))
  var dot = sv('circle', { cx: x(n - 1), cy: y(vals[n - 1]), r: 3, class: 'qf-k-spark-dot' })
  if (accent) dot.style.fill = accent
  s.appendChild(dot)
  return s
}
function listAttr(e, name) {
  var v = e.getAttribute(name)
  if (!v) return null
  var j = /^\s*\[/.test(v) ? json(v) : null
  return (Array.isArray(j) ? j : v.split(/[\s,;]+/).filter(Boolean)).map(num)
}
define('qf-sparkline', {
  render: function () {
    var dt = this.data, vals = listAttr(this, 'values') || (Array.isArray(dt) ? dt.map(num) : dt && dt.values ? dt.values.map(num) : [])
    if (!vals.length) return
    this.setAttribute('role', 'img')
    this.setAttribute('aria-label', 'Trend: ' + vals.join(', '))
    this.appendChild(sparkSvg(vals, num(this.getAttribute('width')) || 96, num(this.getAttribute('height')) || 26, this.hasAttribute('area')))
  },
}, ['values', 'width', 'height', 'area'])

define('qf-stat', {
  render: function () {
    var g = this.getAttribute.bind(this)
    this.classList.add('qf-k-stat')
    this.appendChild(el('div', 'qf-k-stat-label', g('label') || ''))
    var row = el('div', 'qf-k-stat-row')
    var vt = g('value') || '–', ve = el('div', 'qf-k-stat-value', vt)
    row.appendChild(ve)
    // Live data: count from the old number to the new one, and flash the change.
    var was = this.__shown, a = this.__live && was != null ? K.numParts(was) : null, b = K.numParts(vt)
    this.__shown = vt
    if (this.__live && was != null && was !== vt) {
      this.classList.remove('qf-k-changed')
      void this.offsetWidth
      this.classList.add('qf-k-changed')
    }
    if (a && b && a.n !== b.n && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var t0 = performance.now(), from = a.n, to = b.n
      var show = function (n) { return b.pre + (b.sep ? n.toLocaleString('en-US', { minimumFractionDigits: b.dec, maximumFractionDigits: b.dec }) : n.toFixed(b.dec)) + b.post }
      var step = function (t) {
        var k = Math.min(1, (t - t0) / 500), e = 1 - Math.pow(1 - k, 3)
        if (!ve.isConnected) return
        ve.textContent = k >= 1 ? vt : show(from + (to - from) * e)
        if (k < 1) requestAnimationFrame(step)
      }
      ve.textContent = show(from)
      requestAnimationFrame(step)
    }
    var dl = g('delta')
    if (dl) {
      var neg = /^\s*[-−]/.test(dl), flat = num(dl.replace('−', '-')) === 0
      var good = (g('good') || 'up') === 'up' ? !neg : neg
      var p = el('span', 'qf-k-delta ' + (flat ? 'qf-k-delta--flat' : good ? 'qf-k-delta--good' : 'qf-k-delta--bad'))
      p.appendChild(el('span', 'qf-k-delta-a', flat ? '→' : neg ? '↓' : '↑'))
      p.appendChild(d.createTextNode(dl.replace(/^\s*[+\-−]\s*/, '')))
      p.title = (flat ? 'No change' : good ? 'Better' : 'Worse') + (g('vs') ? ' vs ' + g('vs') : '')
      row.appendChild(p)
    }
    this.appendChild(row)
    var foot = el('div', 'qf-k-stat-foot'), note = g('note') || (g('vs') ? 'vs ' + g('vs') : '')
    if (note) foot.appendChild(el('span', null, note))
    var tr = listAttr(this, 'trend')
    if (tr && tr.length > 1) foot.appendChild(sparkSvg(tr, 60, 26, true, 'var(--qf-accent)'))
    if (foot.childNodes.length) this.appendChild(foot)
  },
}, ['label', 'value', 'delta', 'good', 'note', 'trend', 'vs'])
