/*
 * Agent Chat page structure (injected into every page with forms.js, inside the page bridge of
 * ../page.ts: d, de, send, soon and the forms.js helpers are in scope).
 *
 * - Header: a page with a <title> and no heading at its top gets one: the title as <h1>, and as
 *   intro the page's <meta name="description">, else its first paragraph when that is the first
 *   thing on the page. Off with <meta name="qf-header" content="off"> (or qf-style none), and for
 *   pages that lay out <body> themselves (a flex row or a grid with columns).
 * - Previews for plain choice groups: an element with data-qf-preview inside an option's label is
 *   moved into one preview pane under the group, which shows the option that is hovered, focused or
 *   picked. data-qf-preview="inline" on the group (or a container) keeps each preview in its card.
 */
var QF_SKIP_TAGS = { TITLE: 1, STYLE: 1, SCRIPT: 1, META: 1, LINK: 1, TEMPLATE: 1, NOSCRIPT: 1, BR: 1 }
function qfShown(el) {
  if (el.hidden) return false
  var cs = getComputedStyle(el)
  return cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed' && cs.visibility !== 'hidden'
}
/** The first element child that shows content (not the header we add, not metadata). */
function qfFirstContent(el) {
  for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (QF_SKIP_TAGS[c.tagName] || c.classList.contains('qf-page-head') || (c.type === 'hidden' && c.tagName === 'INPUT')) continue
    if (!qfShown(c)) continue
    return c
  }
  return null
}
/** The heading the page starts with (h1-h3, also inside wrappers like <main> or <form>), or null. */
function qfLeadHeading() {
  var el = d.body && qfFirstContent(d.body), depth = 0
  while (el && depth++ < 5) {
    // h1 / h2 anywhere on the way down; an h3 only as the page's first element.
    if (/^H[12]$/.test(el.tagName) || el.tagName === 'HGROUP' || (el.tagName === 'H3' && depth === 1)) return el
    if (!/^(DIV|MAIN|SECTION|ARTICLE|HEADER|FORM|CENTER)$/.test(el.tagName)) return null
    el = qfFirstContent(el)
  }
  return null
}
function qfPageHeader() {
  var b = d.body
  if (!b || b.hasAttribute('data-qf-head')) return
  b.setAttribute('data-qf-head', '')
  if (!qfStyled() || d.querySelector('meta[name="qf-header"][content="off"]')) return
  var title = (d.title || '').replace(/\s+/g, ' ').trim()
  if (!title || qfLeadHeading()) return
  var h1s = d.querySelectorAll('h1'), i
  for (i = 0; i < h1s.length; i++) if (qfShown(h1s[i]) && h1s[i].getBoundingClientRect().top < 260) return
  // A body laid out as a row or a grid of columns: a header would become one of its cells.
  var bs = getComputedStyle(b)
  if (/flex/.test(bs.display) && !/column/.test(bs.flexDirection)) return
  if (/grid/.test(bs.display) && bs.gridTemplateColumns && bs.gridTemplateColumns.split(' ').length > 1) return
  var head = d.createElement('header'), h = d.createElement('h1'), intro = null
  head.className = 'qf-page-head'
  h.className = 'qf-page-title'
  h.textContent = title
  head.appendChild(h)
  var meta = d.querySelector('meta[name="description"]'), text = meta && (meta.getAttribute('content') || '').trim()
  if (text) {
    intro = d.createElement('p')
    intro.textContent = text
  } else {
    var first = qfFirstContent(b)
    if (first && first.tagName === 'P' && first.textContent.trim().length <= 420 && !first.querySelector('input,select,textarea,button,img,svg,canvas,table')) intro = first
  }
  if (intro) {
    intro.classList.add('qf-page-intro')
    head.appendChild(intro)
  }
  b.insertBefore(head, b.firstChild)
}

// ---- previews for plain choice groups -------------------------------------------------------
/** Move `[data-qf-preview]` out of a styled group's labels into one shared pane (once per group). */
function qfGroupPreviews(box, labels) {
  var items = [], i, p
  for (i = 0; i < labels.length; i++) {
    p = labels[i].querySelector('[data-qf-preview]')
    if (p) items.push({ label: labels[i], el: p })
  }
  if (!items.length) return
  var inline = box.closest('[data-qf-preview="inline"]') || items[0].el.getAttribute('data-qf-preview') === 'inline'
  box.setAttribute('data-qf-has-preview', inline ? 'inline' : 'shared')
  if (inline) {
    for (i = 0; i < items.length; i++) items[i].el.classList.add('qf-preview-inline')
    return
  }
  var pane = d.createElement('div'), cap = d.createElement('div'), stage = d.createElement('div')
  pane.className = 'qf-preview'
  cap.className = 'qf-preview-cap'
  stage.className = 'qf-preview-stage'
  pane.appendChild(cap)
  pane.appendChild(stage)
  pane.setAttribute('aria-live', 'polite')
  for (i = 0; i < items.length; i++) {
    items[i].el.classList.add('qf-preview-item')
    items[i].el.setAttribute('data-qf-off', '')
    stage.appendChild(items[i].el)
  }
  box.parentNode.insertBefore(pane, box.nextSibling)
  var hover = null
  function input(l) { return l.querySelector('input') }
  function show() {
    var pick = null, j
    if (hover) pick = hover
    else for (j = 0; j < items.length; j++) if (input(items[j].label) && input(items[j].label).checked) { pick = items[j]; break }
    if (!pick) pick = items[0]
    for (j = 0; j < items.length; j++) items[j].el.toggleAttribute('data-qf-off', items[j] !== pick)
    var t = qfOptText(pick.label)
    var picked = !!(input(pick.label) || {}).checked
    cap.textContent = (picked && !(hover && hover !== pick) ? 'Your pick · ' : 'Preview · ') + (t || 'option')
    soon()
  }
  items.forEach(function (it) {
    it.label.addEventListener('pointerenter', function () { hover = it; show() })
    it.label.addEventListener('pointerleave', function () { if (hover === it) { hover = null; show() } })
    var f = input(it.label)
    if (f) {
      f.addEventListener('focus', function () { if (f.matches(':focus-visible')) { hover = it; show() } })
      f.addEventListener('blur', function () { if (hover === it) { hover = null; show() } })
    }
  })
  box.addEventListener('change', show)
  addEventListener('qf:answer', show)
  show()
}

// ---- wide content --------------------------------------------------------------------------------
/** Does something between `el` and the page already scroll or clip sideways? */
function qfInScroller(el) {
  for (var p = el.parentElement; p && p !== d.body; p = p.parentElement) {
    var o = getComputedStyle(p).overflowX
    if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true
  }
  return false
}
/** A table wider than the frame scrolls in its own box (the page itself never scrolls sideways). */
function qfFitWide() {
  if (!d.body || !qfStyled()) return
  var W = de.clientWidth, t = d.querySelectorAll('table'), i, el, box
  for (i = 0; i < t.length; i++) {
    el = t[i]
    if (el.parentElement && el.parentElement.classList.contains('qf-scroll')) continue
    if (el.getBoundingClientRect().right <= W + 1 || qfInScroller(el)) continue
    box = d.createElement('div')
    box.className = 'qf-scroll'
    el.parentNode.insertBefore(box, el)
    box.appendChild(el)
  }
}
var qfFitT = 0
function qfFitSoon() { clearTimeout(qfFitT); qfFitT = setTimeout(qfFitWide, 120) }
addEventListener('load', qfFitWide)
addEventListener('resize', qfFitSoon)
