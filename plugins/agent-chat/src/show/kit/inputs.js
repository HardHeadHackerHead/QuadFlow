// ---- inputs: <qf-table>, <qf-rank>, <qf-kanban>, <qf-options>, <qf-slider>, <qf-rating>, <qf-tags>
// Each one with name="…" is an answer field (core.js); without a name it is only shown.
function live(host) {
  var r = el('div', 'qf-k-sr')
  r.setAttribute('aria-live', 'polite')
  host.appendChild(r)
  return function (t) { r.textContent = t }
}

// A data table: sortable, filterable, sticky header, numbers right-aligned; `selectable`
// (single | multi) makes the selected rows' ids the answer.
define('qf-table', {
  render: function () {
    var self = this, t = K.table(this.data), cols = t.columns, sel = this.getAttribute('selectable')
    var multi = sel !== null && sel !== 'single', selectable = sel !== null, f = fmtOf(this)
    if (!this.__sort) this.__sort = { key: this.getAttribute('sort') || null, dir: this.getAttribute('sort-dir') || 'asc' }
    var chosen = current(this, multi ? [] : null)
    var picked = {}
    ;(Array.isArray(chosen) ? chosen : chosen != null ? [chosen] : []).forEach(function (id) { picked[String(id)] = 1 })
    var top = el('div', 'qf-k-table-top'), q = this.__q || ''
    if (this.hasAttribute('filter') || t.rows.length > 10) {
      var fi = el('input', 'qf-k-filter')
      fi.type = 'search'
      fi.placeholder = this.getAttribute('filter') || 'Filter…'
      fi.value = q
      fi.setAttribute('aria-label', 'Filter rows')
      fi.addEventListener('input', function () { self.__q = fi.value; draw() })
      top.appendChild(fi)
    }
    var count = el('span', 'qf-k-table-count')
    top.appendChild(count)
    this.appendChild(top)
    var wrap = el('div', 'qf-k-table-wrap')
    wrap.style.maxHeight = (this.getAttribute('max-height') || '420') + (/^\d+$/.test(this.getAttribute('max-height') || '420') ? 'px' : '')
    var table = el('table', 'qf-k-table'), thead = el('thead'), hr = el('tr'), tbody = el('tbody')
    if (selectable) {
      var th0 = el('th', 'qf-k-sel')
      if (multi) {
        var all = el('input')
        all.type = 'checkbox'
        all.setAttribute('aria-label', 'Select all shown rows')
        all.addEventListener('change', function () {
          var ids = shown().map(function (x) { return x.id })
          ids.forEach(function (id) { if (all.checked) picked[id] = 1; else delete picked[id] })
          commit()
        })
        th0.appendChild(all)
      }
      hr.appendChild(th0)
    }
    cols.forEach(function (c) {
      var th = el('th', c.type === 'number' ? 'qf-k-num' : null), b = btn('qf-k-sort', c.label)
      th.setAttribute('aria-sort', self.__sort.key === c.key ? (self.__sort.dir === 'desc' ? 'descending' : 'ascending') : 'none')
      b.appendChild(el('span', 'qf-k-sort-i', self.__sort.key === c.key ? (self.__sort.dir === 'desc' ? '↓' : '↑') : '↕'))
      b.addEventListener('click', function () {
        if (self.__sort.key === c.key) self.__sort.dir = self.__sort.dir === 'asc' ? 'desc' : 'asc'
        else self.__sort = { key: c.key, dir: c.type === 'number' ? 'desc' : 'asc' }
        self.qfRender()
      })
      th.appendChild(b)
      hr.appendChild(th)
    })
    thead.appendChild(hr)
    table.appendChild(thead)
    table.appendChild(tbody)
    wrap.appendChild(table)
    this.appendChild(wrap)
    var rows = t.rows.map(function (r, i) { return { r: r, id: K.rowId(r, i, cols) } })
    function shown() {
      var base = rows
      if (self.__sort.key) {
        var col = cols.filter(function (c) { return c.key === self.__sort.key })[0]
        if (col) { var sorted = K.sortRows(rows.map(function (x) { return x.r }), col, self.__sort.dir); base = sorted.map(function (r) { return rows[t.rows.indexOf(r)] }) }
      }
      var keep = K.filterRows(base.map(function (x) { return x.r }), self.__q, cols)
      return base.filter(function (x) { return keep.indexOf(x.r) >= 0 })
    }
    function commit() {
      var ids = rows.filter(function (x) { return picked[x.id] }).map(function (x) { return x.id })
      self.qfSet(multi ? ids : ids[0] != null ? ids[0] : null)
      draw()
    }
    function draw() {
      tbody.textContent = ''
      var list = shown(), nsel = 0
      list.forEach(function (x) {
        var tr = el('tr')
        if (selectable) {
          var on = !!picked[x.id]
          if (on) { tr.classList.add('qf-k-picked'); nsel++ }
          var td0 = el('td', 'qf-k-sel'), box = el('input')
          box.type = multi ? 'checkbox' : 'radio'
          box.checked = on
          box.setAttribute('aria-label', 'Select ' + x.id)
          box.addEventListener('change', function () {
            if (!multi) picked = {}
            if (box.checked) picked[x.id] = 1
            else delete picked[x.id]
            commit()
          })
          td0.appendChild(box)
          tr.appendChild(td0)
          tr.addEventListener('click', function (e) { if (e.target.tagName !== 'INPUT' && !box.disabled) box.click() })
        }
        cols.forEach(function (c) {
          var v = x.r[c.key], td = el('td', c.type === 'number' ? 'qf-k-num' : null)
          td.textContent = v == null ? '' : c.type === 'number' && typeof v === 'number' ? f(v) : String(v)
          tr.appendChild(td)
        })
        tbody.appendChild(tr)
      })
      if (!list.length) {
        var tr = el('tr'), td = el('td', 'qf-k-empty', 'No matching rows')
        td.colSpan = cols.length + (selectable ? 1 : 0)
        tr.appendChild(td)
        tbody.appendChild(tr)
      }
      var totalSel = Object.keys(picked).length
      count.textContent = (list.length === rows.length ? rows.length + ' rows' : list.length + ' of ' + rows.length + ' rows') + (selectable && totalSel ? ' · ' + totalSel + ' selected' : '')
      if (all) { all.checked = list.length > 0 && nsel === list.length; all.indeterminate = nsel > 0 && nsel < list.length }
      if (isLocked() && self.__in) self.qfLock(true)
    }
    draw()
  },
}, ['selectable', 'filter', 'max-height', 'unit', 'prefix'])

// Reorder a list: drag the handle, or focus an item and use Alt+↑/↓ (or the arrow buttons).
define('qf-rank', {
  render: function () {
    var self = this, base = K.items(this.data && (this.data.items || this.data)), items = K.order(base, current(this, null))
    var say = live(this)
    var ol = el('ol', 'qf-k-rank')
    ol.setAttribute('aria-label', this.getAttribute('label') || 'Ranked list: Alt+Up and Alt+Down move the focused item')
    function set(next, focusId) {
      items = next
      self.qfSet(items.map(function (x) { return x.id }))
      draw(focusId)
    }
    function move(i, to, focus) {
      if (to < 0 || to >= items.length || isLocked()) return
      var x = items[i]
      set(K.move(items, i, to), focus ? x.id : null)
      say(x.label + ', position ' + (to + 1) + ' of ' + items.length)
    }
    function draw(focusId) {
      ol.textContent = ''
      items.forEach(function (x, i) {
        var li = el('li', 'qf-k-rank-i')
        li.tabIndex = 0
        li.setAttribute('data-id', x.id)
        li.setAttribute('aria-label', (i + 1) + '. ' + x.label)
        var h = el('span', 'qf-k-grip')
        h.setAttribute('aria-hidden', 'true')
        li.appendChild(h)
        li.appendChild(el('span', 'qf-k-rank-n', String(i + 1)))
        var body = el('span', 'qf-k-rank-b')
        body.appendChild(el('span', 'qf-k-rank-t', x.label))
        if (x.desc || x.description) body.appendChild(el('span', 'qf-k-rank-d', x.desc || x.description))
        li.appendChild(body)
        var up = btn('qf-k-icon', '↑', 'Move up'), dn = btn('qf-k-icon', '↓', 'Move down')
        if (i === 0) up.setAttribute('data-qf-off', '')
        if (i === items.length - 1) dn.setAttribute('data-qf-off', '')
        up.disabled = i === 0
        dn.disabled = i === items.length - 1
        up.addEventListener('click', function () { move(i, i - 1, true) })
        dn.addEventListener('click', function () { move(i, i + 1, true) })
        var tools = el('span', 'qf-k-rank-tools')
        tools.appendChild(up)
        tools.appendChild(dn)
        li.appendChild(tools)
        li.addEventListener('keydown', function (e) {
          if (e.target !== li) return
          if ((e.altKey || e.ctrlKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(i, i + (e.key === 'ArrowUp' ? -1 : 1), true) }
          else if (e.key === 'ArrowUp' && li.previousSibling) { e.preventDefault(); li.previousSibling.focus() }
          else if (e.key === 'ArrowDown' && li.nextSibling) { e.preventDefault(); li.nextSibling.focus() }
        })
        h.addEventListener('pointerdown', function (e) { drag(e, li, i) })
        ol.appendChild(li)
        if (focusId === x.id) li.focus()
      })
      if (isLocked() && self.__in) self.qfLock(true)
    }
    function drag(e, li, from) {
      if (isLocked() || e.button !== 0) return
      e.preventDefault()
      var rect = li.getBoundingClientRect(), dy = e.clientY - rect.top, to = from
      var ghost = li.cloneNode(true)
      ghost.className += ' qf-k-ghost'
      ghost.style.width = rect.width + 'px'
      ghost.style.left = rect.left + 'px'
      ghost.style.top = rect.top + 'px'
      d.body.appendChild(ghost)
      li.classList.add('qf-k-placeholder')
      var mv = function (ev) {
        ghost.style.top = ev.clientY - dy + 'px'
        var kids = [].slice.call(ol.children), y = ev.clientY, k
        to = kids.length - 1
        for (k = 0; k < kids.length; k++) { var r = kids[k].getBoundingClientRect(); if (y < r.top + r.height / 2) { to = k; break } }
        var cur = kids.indexOf(li)
        if (to !== cur) { if (to > cur) ol.insertBefore(li, kids[to].nextSibling); else ol.insertBefore(li, kids[to]) }
      }
      var up = function () {
        removeEventListener('pointermove', mv)
        removeEventListener('pointerup', up)
        removeEventListener('pointercancel', up)
        ghost.remove()
        var at = [].slice.call(ol.children).indexOf(li)
        li.classList.remove('qf-k-placeholder')
        if (at !== from) move(from, at, true)
        else draw(items[from].id)
      }
      addEventListener('pointermove', mv)
      addEventListener('pointerup', up)
      addEventListener('pointercancel', up)
    }
    this.appendChild(ol)
    draw()
    if (this.__in && this.qfGet() === null) this.__in.value = JSON.stringify(items.map(function (x) { return x.id }))
  },
  qfSummary: function () {
    var items = K.order(K.items(this.data && (this.data.items || this.data)), this.value)
    return items.map(function (x, i) { return (i + 1) + '. ' + x.label }).join(String.fromCharCode(10))
  },
}, ['label'])

// Cards in columns: drag cards between columns, or focus a card and use Alt+←/→ (column) and
// Alt+↑/↓ (order). The answer is {columnId: [cardIds]}.
define('qf-kanban', {
  render: function () {
    var self = this, cols = K.boardRestore(K.board(this.data), current(this, null)), say = live(this)
    var board = el('div', 'qf-k-board')
    function commit(focusId) { self.qfSet(K.boardValue(cols)); draw(focusId) }
    function where(id) { for (var c = 0; c < cols.length; c++) for (var k = 0; k < cols[c].cards.length; k++) if (cols[c].cards[k].id === id) return { c: c, k: k }
      return null
    }
    function place(id, c, k) {
      if (isLocked()) return
      var w = where(id), card = cols[w.c].cards.splice(w.k, 1)[0]
      c = Math.max(0, Math.min(cols.length - 1, c))
      k = Math.max(0, Math.min(cols[c].cards.length, k))
      cols[c].cards.splice(k, 0, card)
      commit(id)
      say(card.label + ' → ' + cols[c].title + ', ' + (k + 1) + ' of ' + cols[c].cards.length)
    }
    function draw(focusId) {
      board.textContent = ''
      cols.forEach(function (col, ci) {
        var c = el('section', 'qf-k-col')
        c.setAttribute('data-col', col.id)
        var h = el('header', 'qf-k-col-h')
        h.appendChild(el('span', 'qf-k-col-t', col.title))
        h.appendChild(el('span', 'qf-k-col-n', String(col.cards.length)))
        c.appendChild(h)
        var list = el('div', 'qf-k-col-list')
        col.cards.forEach(function (x, k) {
          var card = el('div', 'qf-k-card')
          card.tabIndex = 0
          card.setAttribute('data-id', x.id)
          card.setAttribute('aria-label', x.label + ' in ' + col.title + '. Alt+arrow keys move it.')
          card.appendChild(el('div', 'qf-k-card-t', x.label))
          if (x.desc || x.description) card.appendChild(el('div', 'qf-k-card-d', x.desc || x.description))
          if (x.tag) card.appendChild(el('span', 'qf-k-tag', x.tag))
          card.addEventListener('keydown', function (e) {
            if (!e.altKey && !e.ctrlKey) return
            var m = { ArrowLeft: [ci - 1, 0], ArrowRight: [ci + 1, 0], ArrowUp: [ci, k - 1], ArrowDown: [ci, k + 1] }[e.key]
            if (!m) return
            e.preventDefault()
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (m[0] >= 0 && m[0] < cols.length) place(x.id, m[0], cols[m[0]].cards.length) }
            else if (m[1] >= 0 && m[1] < col.cards.length) place(x.id, ci, m[1])
          })
          card.addEventListener('pointerdown', function (e) { drag(e, card, x) })
          list.appendChild(card)
          if (focusId === x.id) setTimeout(function () { card.focus() })
        })
        if (!col.cards.length) list.appendChild(el('div', 'qf-k-col-empty', 'Drop cards here'))
        c.appendChild(list)
        board.appendChild(c)
      })
      if (isLocked() && self.__in) self.qfLock(true)
    }
    function drag(e, card, x) {
      if (isLocked() || e.button !== 0) return
      var r = card.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, ox = sx - r.left, oy = sy - r.top, ghost = null, target = null
      var marker = el('div', 'qf-k-drop')
      var mv = function (ev) {
        if (!ghost) {
          if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return
          ghost = card.cloneNode(true)
          ghost.className += ' qf-k-ghost'
          ghost.style.width = r.width + 'px'
          d.body.appendChild(ghost)
          card.classList.add('qf-k-placeholder')
        }
        ev.preventDefault()
        ghost.style.left = ev.clientX - ox + 'px'
        ghost.style.top = ev.clientY - oy + 'px'
        ghost.style.display = 'none'
        var under = d.elementFromPoint(ev.clientX, ev.clientY)
        ghost.style.display = ''
        var col = under && under.closest ? under.closest('.qf-k-col') : null
        ;[].forEach.call(board.querySelectorAll('.qf-k-col'), function (c) { c.classList.toggle('qf-k-over', c === col) })
        if (!col) { target = null; marker.remove(); return }
        var list = col.querySelector('.qf-k-col-list'), cards = [].slice.call(list.querySelectorAll('.qf-k-card:not(.qf-k-placeholder)')), k = cards.length
        for (var i = 0; i < cards.length; i++) { var cr = cards[i].getBoundingClientRect(); if (ev.clientY < cr.top + cr.height / 2) { k = i; break } }
        target = { c: [].indexOf.call(board.children, col), k: k }
        list.insertBefore(marker, cards[k] || null)
      }
      var up = function () {
        removeEventListener('pointermove', mv)
        removeEventListener('pointerup', up)
        removeEventListener('pointercancel', up)
        marker.remove()
        if (!ghost) return
        ghost.remove()
        card.classList.remove('qf-k-placeholder')
        ;[].forEach.call(board.querySelectorAll('.qf-k-over'), function (c) { c.classList.remove('qf-k-over') })
        if (target) {
          var w = where(x.id), k = target.k
          // the card's own slot was skipped when counting
          place(x.id, target.c, w.c === target.c && w.k < k ? k : k)
        }
      }
      addEventListener('pointermove', mv)
      addEventListener('pointerup', up)
      addEventListener('pointercancel', up)
    }
    this.appendChild(board)
    draw()
    if (this.__in && this.qfGet() === null) this.__in.value = JSON.stringify(K.boardValue(cols))
  },
}, [])

// Options side by side: title, summary, pros / cons, facts; pick one (or several with `multiple`).
define('qf-options', {
  render: function () {
    var self = this, raw = this.data, opts = K.items(raw && raw.options ? raw.options : raw), multi = this.hasAttribute('multiple')
    var val = current(this, multi ? [] : null)
    var grid = el('div', 'qf-k-options')
    grid.setAttribute('role', multi ? 'group' : 'radiogroup')
    var answer = !!this.__in
    opts.forEach(function (o) {
      var on = multi ? val.indexOf(o.id) >= 0 : val === o.id
      var card = el('div', 'qf-k-option' + (on ? ' qf-k-picked' : '') + (o.recommended ? ' qf-k-rec' : ''))
      var head = el('div', 'qf-k-option-h')
      if (o.badge || o.recommended) head.appendChild(el('span', 'qf-k-badge', o.badge || 'Recommended'))
      head.appendChild(el('div', 'qf-k-option-t', o.label))
      if (o.summary || o.desc) head.appendChild(el('div', 'qf-k-option-s', o.summary || o.desc))
      card.appendChild(head)
      var lists = [['pros', 'qf-k-pro', '+'], ['cons', 'qf-k-con', '−']]
      lists.forEach(function (L) {
        if (!Array.isArray(o[L[0]]) || !o[L[0]].length) return
        var ul = el('ul', 'qf-k-pc ' + L[1])
        o[L[0]].forEach(function (t) { var li = el('li'); li.appendChild(el('span', 'qf-k-pc-i', L[2])); li.appendChild(d.createTextNode(String(t))); ul.appendChild(li) })
        card.appendChild(ul)
      })
      if (o.facts && typeof o.facts === 'object') {
        var dl = el('dl', 'qf-k-facts')
        Object.keys(o.facts).forEach(function (k) { dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', null, String(o.facts[k]))) })
        card.appendChild(dl)
      }
      if (answer) {
        var b = btn('qf-k-pick' + (on ? ' qf-k-pick--on' : ''), on ? (multi ? '✓ Selected' : '✓ Chosen') : multi ? 'Select' : 'Choose', (multi ? 'Select ' : 'Choose ') + o.label)
        b.setAttribute(multi ? 'aria-pressed' : 'aria-checked', String(on))
        if (!multi) b.setAttribute('role', 'radio')
        b.addEventListener('click', function () {
          if (isLocked()) return
          var v
          if (multi) { v = val.slice(); var at = v.indexOf(o.id); if (at >= 0) v.splice(at, 1); else v.push(o.id) }
          else v = o.id
          self.qfSet(v)
          self.qfRender()
          var again = self.querySelector('.qf-k-option:nth-child(' + (opts.indexOf(o) + 1) + ') .qf-k-pick')
          if (again) again.focus()
        })
        card.appendChild(b)
        card.addEventListener('click', function (e) { if (!e.target.closest('button') && !b.disabled) b.click() })
      }
      grid.appendChild(card)
    })
    this.appendChild(grid)
  },
  qfSummary: function () {
    var raw = this.data, opts = K.items(raw && raw.options ? raw.options : raw), v = this.value
    var ids = Array.isArray(v) ? v : v == null ? [] : [v]
    return ids.map(function (id) { var o = opts.filter(function (x) { return x.id === id })[0]; return o ? o.label : id }).join(', ')
  },
}, ['multiple'])

// A value on a scale: <qf-slider name min max step value unit>.
define('qf-slider', {
  render: function () {
    var self = this, g = this.getAttribute.bind(this), min = num(g('min') || 0), max = g('max') != null ? num(g('max')) : 100
    var step = g('step') || 'any', f = fmtOf(this), v = num(current(this, g('value') != null ? num(g('value')) : (min + max) / 2))
    var labels = (g('labels') || '').split('|').map(function (s) { return s.trim() }).filter(Boolean)
    var top = el('div', 'qf-k-slider-top')
    if (g('label')) top.appendChild(el('span', 'qf-k-slider-l', g('label')))
    var out = el('output', 'qf-k-slider-v', f(v))
    top.appendChild(out)
    this.appendChild(top)
    var r = el('input', 'qf-k-range')
    r.type = 'range'
    r.min = String(min)
    r.max = String(max)
    r.step = step === 'any' ? String((max - min) / 100 > 1 ? Math.round((max - min) / 100) : 'any') : step
    r.value = String(v)
    r.setAttribute('aria-label', g('label') || g('name') || 'Value')
    var paint = function () { r.style.setProperty('--qf-p', ((num(r.value) - min) / (max - min || 1)) * 100 + '%') }
    paint()
    r.addEventListener('input', function (e) { e.stopPropagation(); out.textContent = f(num(r.value)); paint(); self.qfSet(num(r.value)) })
    r.addEventListener('change', function (e) { e.stopPropagation() })
    this.appendChild(r)
    var scale = el('div', 'qf-k-slider-scale')
    if (labels.length) labels.forEach(function (l) { scale.appendChild(el('span', null, l)) })
    else { scale.appendChild(el('span', null, f(min))); scale.appendChild(el('span', null, f(max))) }
    this.appendChild(scale)
    if (this.__in && this.qfGet() === null) this.__in.value = JSON.stringify(v)
  },
}, ['min', 'max', 'step', 'unit', 'prefix', 'label', 'labels'])

// Stars: <qf-rating name max="5" labels="Poor|Fair|Good|Great|Excellent">.
define('qf-rating', {
  render: function () {
    var self = this, max = Math.max(2, Math.min(10, num(this.getAttribute('max') || 5))), v = current(this, null)
    var labels = (this.getAttribute('labels') || '').split('|').map(function (s) { return s.trim() })
    var row = el('div', 'qf-k-rating')
    row.setAttribute('role', 'radiogroup')
    row.setAttribute('aria-label', this.getAttribute('label') || 'Rating')
    var cap = el('span', 'qf-k-rating-cap')
    var paint = function (n) {
      ;[].forEach.call(row.querySelectorAll('.qf-k-star'), function (s, i) { s.classList.toggle('qf-k-on', i < n) })
      cap.textContent = n ? labels[n - 1] || n + ' of ' + max : self.getAttribute('placeholder') || 'Not rated'
      cap.classList.toggle('qf-k-muted', !n)
    }
    for (var i = 1; i <= max; i++) (function (i) {
      var b = btn('qf-k-star', '★', (labels[i - 1] || i + ' of ' + max))
      b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String(v === i))
      b.tabIndex = (v || 1) === i ? 0 : -1
      b.addEventListener('click', function () { var nv = v === i && !self.hasAttribute('required') ? null : i; self.qfSet(nv); self.qfRender(); var f = self.querySelectorAll('.qf-k-star')[(nv || i) - 1]; if (f) f.focus() })
      b.addEventListener('pointerenter', function () { if (!isLocked()) paint(i) })
      b.addEventListener('pointerleave', function () { paint(v || 0) })
      b.addEventListener('keydown', function (e) {
        var k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
        if (!k) return
        e.preventDefault()
        var n = Math.max(1, Math.min(max, (v || 0) + k))
        self.qfSet(n)
        self.qfRender()
        self.querySelectorAll('.qf-k-star')[n - 1].focus()
      })
      row.appendChild(b)
    })(i)
    row.appendChild(cap)
    this.appendChild(row)
    paint(v || 0)
  },
}, ['max', 'labels', 'label', 'placeholder'])

// Free tags with suggestions: Enter or comma adds, Backspace removes the last.
define('qf-tags', {
  render: function () {
    var self = this, g = this.getAttribute.bind(this)
    var init = (g('value') || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
    var tags = current(this, init)
    if (!Array.isArray(tags)) tags = []
    var sugg = (g('suggestions') || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
    var max = num(g('max')) || 0
    var box = el('div', 'qf-k-tags')
    var input = el('input', 'qf-k-tags-in')
    input.placeholder = tags.length ? '' : g('placeholder') || 'Add a tag…'
    input.setAttribute('aria-label', g('label') || 'Add a tag')
    function set(next, keepFocus) { tags = next; self.qfSet(tags); self.qfRender(); if (keepFocus) { var i = self.querySelector('.qf-k-tags-in'); if (i) i.focus() } }
    function add(t) {
      t = t.trim().replace(/,$/, '')
      if (!t || tags.some(function (x) { return x.toLowerCase() === t.toLowerCase() }) || (max && tags.length >= max)) return false
      set(tags.concat([t]), true)
      return true
    }
    tags.forEach(function (t, i) {
      var chip = el('span', 'qf-k-chip-t')
      chip.appendChild(d.createTextNode(t))
      var x = btn('qf-k-chip-x', '×', 'Remove ' + t)
      x.addEventListener('click', function () { var n = tags.slice(); n.splice(i, 1); set(n, true) })
      chip.appendChild(x)
      box.appendChild(chip)
    })
    input.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) { e.preventDefault(); add(input.value) }
      else if (e.key === 'Enter') e.preventDefault()
      else if (e.key === 'Backspace' && !input.value && tags.length) set(tags.slice(0, -1), true)
    })
    input.addEventListener('input', function (e) { e.stopPropagation() })
    input.addEventListener('change', function (e) { e.stopPropagation() })
    input.addEventListener('blur', function () { if (input.value.trim()) add(input.value) })
    box.appendChild(input)
    box.addEventListener('click', function (e) { if (e.target === box) input.focus() })
    this.appendChild(box)
    if (this.__in && this.qfGet() === null && tags.length) this.__in.value = JSON.stringify(tags)
    var left = sugg.filter(function (s) { return !tags.some(function (t) { return t.toLowerCase() === s.toLowerCase() }) })
    if (left.length) {
      var sl = el('div', 'qf-k-sugg')
      left.forEach(function (s) { var b = btn('qf-k-sugg-b', '+ ' + s); b.addEventListener('click', function () { add(s) }); sl.appendChild(b) })
      this.appendChild(sl)
    }
  },
}, ['suggestions', 'max', 'placeholder', 'label'])
