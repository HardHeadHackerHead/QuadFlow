/*
 * Agent Chat page forms (injected into every page shown with `quadflow show`, inside the page
 * bridge of ../page.ts, which provides d, de, send, soon, post, fields, qfCapture).
 *
 * - Styling: <html class="qf-f"> turns on forms.css (opt out: <meta name="qf-style" content="none">
 *   for the page, class="qf-plain" for a part of it).
 * - Choices: each radio / checkbox group gets a style by its content (segmented / pills / cards /
 *   list), or the one forced with data-qf-choices on a container or input. Inputs stay in the DOM
 *   (visually hidden in buttons and cards), so capture, restore and the keyboard keep working.
 * - Required fields are marked; a submit is checked first (errors inline, first invalid focused).
 * - The submit row of a form sticks to the bottom of the frame; the chat is told where the submit
 *   button is, so its own bar can offer Submit while that button is out of view.
 */
var QF_CHOICE_STYLES = { segmented: 1, pills: 1, cards: 1, list: 1 }
/**
 * The automatic style of a choice group: {type:'radio'|'checkbox', count, maxLen (longest label
 * text, descriptions left out), hasDesc, descLen (longest description), hasCode (code / kbd in a
 * label), multiline (a <br> or a block inside a label), forced}. Segmented and pills only for
 * short one-line labels; anything with a description, code, long or multi-line text is cards or a
 * list.
 */
function qfChoiceStyle(g) {
  if (g.forced && QF_CHOICE_STYLES[g.forced]) return g.forced
  if (g.count < 2) return null
  if (g.hasDesc) return g.count > 6 ? 'list' : 'cards'
  if (g.hasCode || g.multiline || g.maxLen > 22) return 'list'
  if (g.count <= 5) return g.type === 'radio' ? 'segmented' : 'pills'
  return 'list'
}
/** Cards with long text go one per row (full width) instead of side by side. */
function qfChoiceWide(g) {
  return !!(g.hasCode || g.multiline || (g.descLen || 0) > 70 || g.maxLen > 32)
}
var qfFormsSeq = 0
function qfStyled() { return !d.querySelector('meta[name="qf-style"][content="none"]') }
function qfOut(el) { return !el || !!(el.closest && el.closest('.qf-plain,[data-qf-kit]')) }
function qfLabelOf(f) {
  var l = f.closest && f.closest('label')
  if (l) return l
  if (f.id) { try { return d.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(f.id) : f.id) + '"]') } catch (e) {} }
  return null
}
var QF_DESC_SEL = 'small,.desc,[data-desc],p,.qf-desc'
function qfOptText(l) {
  var t = '', n, i
  for (i = 0; i < l.childNodes.length; i++) {
    n = l.childNodes[i]
    if (n.nodeType === 3) t += n.textContent
    else if (n.nodeType === 1 && !n.matches(QF_DESC_SEL) && n.tagName !== 'INPUT') t += n.textContent
  }
  return t.replace(/\s+/g, ' ').trim()
}
/** The nodes from a to b (siblings) are labels / wrappers, <br> and blank text only. */
function qfRunOk(a, b, items) {
  for (var n = a; n; n = n.nextSibling) {
    if (n.nodeType === 1 ? !(items.indexOf(n) >= 0 || n.tagName === 'BR') : n.nodeType === 3 ? /\S/.test(n.textContent) : false) return false
    if (n === b) return true
  }
  return false
}
function qfChoiceGroups(root) {
  var all = root.querySelectorAll('input[type=radio],input[type=checkbox]'), groups = {}, order = [], i, f, k
  for (i = 0; i < all.length; i++) {
    f = all[i]
    if (qfOut(f) || f.hasAttribute('data-qf-done')) continue
    k = (f.form ? 'f' + qfFormId(f.form) : 'd') + '|' + f.type + '|' + (f.name || '#' + i)
    if (!groups[k]) { groups[k] = []; order.push(k) }
    groups[k].push(f)
  }
  for (i = 0; i < order.length; i++) qfStyleGroup(groups[order[i]])
}
function qfFormId(form) { if (!form.__qfId) form.__qfId = ++qfFormsSeq; return form.__qfId }
function qfStyleGroup(inputs) {
  var labels = [], i, f, l, n
  for (i = 0; i < inputs.length; i++) {
    f = inputs[i]
    f.setAttribute('data-qf-done', '')
    l = qfLabelOf(f)
    if (!l || labels.indexOf(l) >= 0) return
    // <input id=x><label for=x>: the input goes into its label.
    if (!l.contains(f)) l.insertBefore(f, l.firstChild)
    labels.push(l)
  }
  // Previews (layout.js) leave the labels while they are measured and wrapped.
  var previews = []
  for (i = 0; i < labels.length; i++) {
    var pv = labels[i].querySelector('[data-qf-preview]')
    if (pv) { previews.push([labels[i], pv]); pv.remove() }
  }
  if (qfStyled()) for (i = 0; i < labels.length; i++) qfWrapOpt(labels[i])
  var putBack = function () { for (var j = 0; j < previews.length; j++) previews[j][0].appendChild(previews[j][1]) }
  var forcedEl = inputs[0].closest('[data-qf-choices]'), forced = forcedEl ? forcedEl.getAttribute('data-qf-choices') : inputs[0].getAttribute('data-qf-choices')
  if (forced === 'none' || forced === 'plain') return putBack()
  var maxLen = 0, hasDesc = false, descLen = 0, hasCode = false, multiline = false
  for (i = 0; i < labels.length; i++) {
    l = labels[i]
    f = inputs[i]
    if (f.getAttribute('data-desc') && !l.querySelector('.qf-desc')) {
      var s = d.createElement('small')
      s.className = 'qf-desc'
      s.textContent = f.getAttribute('data-desc')
      l.appendChild(s)
    }
    var desc = l.querySelector(QF_DESC_SEL)
    if (desc) { hasDesc = true; desc.classList.add('qf-desc'); descLen = Math.max(descLen, desc.textContent.replace(/\s+/g, ' ').trim().length) }
    if (l.querySelector('code,kbd,pre,samp')) hasCode = true
    if (l.querySelector('br,div,ul,ol,pre,table')) multiline = true
    maxLen = Math.max(maxLen, qfOptText(l).length)
  }
  var g = { type: inputs[0].type, count: labels.length, maxLen: maxLen, hasDesc: hasDesc, descLen: descLen, hasCode: hasCode, multiline: multiline, forced: forced }
  var style = qfChoiceStyle(g)
  if (!style) return putBack()
  // The container: the labels' run, or a run of single-label wrappers.
  var items = labels, p = labels[0].parentNode, same = true
  for (i = 1; i < labels.length; i++) if (labels[i].parentNode !== p) same = false
  if (!same) {
    items = []
    for (i = 0; i < labels.length; i++) {
      n = labels[i].parentNode
      if (!n || n.children.length !== 1 || items.indexOf(n) >= 0) return putBack()
      items.push(n)
    }
    p = items[0].parentNode
    for (i = 1; i < items.length; i++) if (items[i].parentNode !== p) return putBack()
  }
  var first = items[0], last = items[items.length - 1]
  if (!qfRunOk(first, last, items)) return putBack()
  var box
  var onlyRun = !p.firstElementChild || (p.firstElementChild === first && p.lastElementChild === last)
  if (onlyRun && p.tagName !== 'FORM' && p.tagName !== 'FIELDSET' && p.tagName !== 'BODY' && p.tagName !== 'LABEL') box = p
  else {
    box = d.createElement('div')
    p.insertBefore(box, first)
    var stop = last.nextSibling
    for (n = first; n && n !== stop; ) { var nx = n.nextSibling; box.appendChild(n); n = nx }
  }
  box.setAttribute('data-qf-cs', style)
  if (style === 'cards' && qfChoiceWide(g)) box.setAttribute('data-qf-wide', '')
  box.classList.add('qf-choices')
  if (inputs[0].type === 'radio' && !box.getAttribute('role')) box.setAttribute('role', 'radiogroup')
  for (i = 0; i < labels.length; i++) {
    l = labels[i]
    l.classList.add('qf-opt')
  }
  var req = false
  for (i = 0; i < inputs.length; i++) if (inputs[i].required) req = true
  if (req) qfMarkGroupRequired(box)
  putBack()
  if (previews.length && typeof qfGroupPreviews === 'function') qfGroupPreviews(box, labels)
}
/**
 * The label's text (everything but its input and description) in one inline span: a flex label
 * would make each text run and inline element its own item and drop the spaces between them.
 */
function qfWrapOpt(l) {
  if (l.querySelector(':scope > .qf-opt-t')) return
  var kids = [].slice.call(l.childNodes), t = null, n, j
  for (j = 0; j < kids.length; j++) {
    n = kids[j]
    if (n.nodeType === 1 && (n.tagName === 'INPUT' || n.matches(QF_DESC_SEL))) continue
    if (n.nodeType !== 1 && n.nodeType !== 3) continue
    if (!t) { t = d.createElement('span'); t.className = 'qf-opt-t'; l.insertBefore(t, n) }
    t.appendChild(n)
  }
  if (!t) return
  // Leading / trailing blanks are layout only (the input and the description sit apart already).
  if (t.firstChild && t.firstChild.nodeType === 3) t.firstChild.textContent = t.firstChild.textContent.replace(/^\s+/, '')
  if (t.lastChild && t.lastChild.nodeType === 3) t.lastChild.textContent = t.lastChild.textContent.replace(/\s+$/, '')
  if (!/\S/.test(t.textContent) && !t.querySelector('img,svg')) t.remove()
}
function qfGroupHead(box) {
  var fs = box.closest('fieldset')
  if (fs && fs.querySelector('legend')) return fs.querySelector('legend')
  var h = box.previousElementSibling
  if (h && !h.matches('input,select,textarea,label,.qf-choices,button') && h.textContent.trim().length < 120) return h
  return null
}
function qfMarkGroupRequired(box) { var h = qfGroupHead(box); if (h) h.setAttribute('data-qf-req', '') }
function qfMarkRequired(root) {
  var f = root.querySelectorAll('[required]'), i, l, box
  for (i = 0; i < f.length; i++) {
    if (qfOut(f[i]) && !(f[i].closest && f[i].closest('[data-qf-kit]'))) continue
    if (f[i].type === 'radio' || f[i].type === 'checkbox') {
      box = f[i].closest('.qf-choices')
      if (box) qfMarkGroupRequired(box)
      else if (f[i].type === 'checkbox' && (l = qfLabelOf(f[i]))) l.setAttribute('data-qf-req', '')
      continue
    }
    if (f[i].tagName && f[i].tagName.indexOf('QF-') === 0) {
      var h = f[i].previousElementSibling
      if (h && h.tagName === 'LABEL') h.setAttribute('data-qf-req', '')
      continue
    }
    l = qfLabelOf(f[i])
    if (l) qfReqLabel(l, f[i])
  }
}
/** Mark a field's label: its own text (before the field) gets the asterisk. */
function qfReqLabel(l, f) {
  if (l.hasAttribute('data-qf-req') || l.querySelector('[data-qf-req]')) return
  if (!l.contains(f)) { l.setAttribute('data-qf-req', ''); return }
  var at = f
  while (at.parentNode !== l) at = at.parentNode
  var lead = [], n
  for (n = l.firstChild; n && n !== at; n = n.nextSibling) lead.push(n)
  if (!lead.some(function (x) { return /\S/.test(x.textContent) })) { l.setAttribute('data-qf-req', ''); return }
  var t = d.createElement('span')
  t.className = 'qf-label-t'
  t.setAttribute('data-qf-req', '')
  l.insertBefore(t, at)
  for (var i = 0; i < lead.length; i++) t.appendChild(lead[i])
}
// ---- validation ------------------------------------------------------------------------------
var qfErrSeq = 0
function qfErrorAfter(el) {
  var box = el.closest && el.closest('.qf-choices')
  if (box) return box
  var kit = el.closest && el.closest('[data-qf-kit]')
  if (kit) return kit
  var l = el.closest && el.closest('label')
  return l || el
}
function qfShowError(el, msg) {
  var at = qfErrorAfter(el), id = at.getAttribute('data-qf-err-id'), e = id ? d.getElementById(id) : null
  if (!e) {
    id = 'qf-err-' + ++qfErrSeq
    e = d.createElement('div')
    e.className = 'qf-err'
    e.id = id
    at.setAttribute('data-qf-err-id', id)
    at.parentNode.insertBefore(e, at.nextSibling)
  }
  e.textContent = msg
  at.setAttribute('data-qf-invalid', '')
  if (el.setAttribute) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', id) }
}
function qfClearError(el) {
  var at = qfErrorAfter(el), id = at.getAttribute('data-qf-err-id'), e = id ? d.getElementById(id) : null
  if (e) e.remove()
  at.removeAttribute('data-qf-err-id')
  at.removeAttribute('data-qf-invalid')
  if (el.removeAttribute) { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby') }
}
function qfEmptyJson(v) { return v === '' || v === 'null' || v === '[]' || v === '{}' || v === '""' }
/** The problem with one field, or ''. Radio / checkbox groups are checked once per name. */
function qfProblem(f, scope) {
  if (f.disabled) return ''
  if (f.hasAttribute('data-qf-json')) return f.hasAttribute('data-qf-required') && qfEmptyJson(f.value) ? (f.getAttribute('data-qf-msg') || 'Required') : ''
  if (f.type === 'radio' || (f.type === 'checkbox' && f.name)) {
    var same = scope.querySelectorAll('input[type="' + f.type + '"]'), group = [], i, any = false, req = false
    for (i = 0; i < same.length; i++) if (same[i].name === f.name) group.push(same[i])
    if (f.type === 'checkbox' && group.length < 2) return f.required && !f.checked ? 'Required' : ''
    for (i = 0; i < group.length; i++) { if (group[i].checked) any = true; if (group[i].required) req = true }
    return req && !any ? (f.type === 'radio' ? 'Choose one' : 'Choose at least one') : ''
  }
  if (f.type === 'checkbox') return f.required && !f.checked ? 'Required' : ''
  if (!f.willValidate || f.checkValidity()) return ''
  if (f.validity && f.validity.valueMissing) return 'Required'
  return f.validationMessage || 'Check this field'
}
/** Check the fields under `scope` (a form, or the page); show errors; focus the first. */
function qfValidate(scope, quiet) {
  scope = scope || d
  return qfValidateFields(scope.querySelectorAll('input,select,textarea'), scope, quiet)
}
/** Check `list` (fields; groups found in their form, else in `scope`); show errors; focus the first. */
function qfValidateFields(list, scope, quiet) {
  var first = null, seen = {}, i, f, p, key
  for (i = 0; i < list.length; i++) {
    f = list[i]
    if (f.closest('.qf-novalidate,[data-qf-novalidate]')) continue
    if (f.type === 'radio' || (f.type === 'checkbox' && f.name)) { key = f.type + '|' + f.name; if (seen[key]) continue; seen[key] = 1 }
    if (f.type === 'hidden' && !f.hasAttribute('data-qf-json')) continue
    p = qfProblem(f, f.form || scope)
    if (p) { if (!quiet) qfShowError(f, p); if (!first) first = f }
    else if (!quiet) qfClearError(f)
  }
  if (first && !quiet) qfFocus(first)
  return !first
}
function qfFocus(f) {
  var kit = f.closest('[data-qf-kit]'), t = f
  if (kit) t = kit.querySelector('button,input:not([type=hidden]),[tabindex]') || kit
  try { t.focus({ preventScroll: true }) } catch (e) {}
  var r = (qfErrorAfter(f) || t).getBoundingClientRect()
  if (r.top < 0 || r.bottom > innerHeight) window.scrollBy(0, r.top - innerHeight / 3)
  send({ type: 'reveal', top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY) })
}
function qfOnFix(e) {
  var t = e.target
  if (!t || !t.closest) return
  var at = qfErrorAfter(t)
  if (at && at.hasAttribute('data-qf-invalid') && !qfProblem(t, t.form || d)) qfClearError(t)
}
// ---- the submit row ----------------------------------------------------------------------------
function qfSubmitOf(form) {
  var b = form.querySelectorAll('button:not([type=button]):not([type=reset]),input[type=submit]')
  for (var i = b.length - 1; i >= 0; i--) if (!b[i].closest('[data-qf-kit]')) return b[i]
  return null
}
function qfActions(form) {
  if (form.hasAttribute('data-qf-actions-done')) return
  form.setAttribute('data-qf-actions-done', '')
  var b = qfSubmitOf(form)
  if (!b || qfOut(b)) return
  var p = b.parentNode, ok = p !== form && p.tagName !== 'LABEL', i
  if (ok) for (i = 0; i < p.children.length; i++) if (!p.children[i].matches('button,input[type=submit],input[type=button],input[type=reset],a,span,small')) ok = false
  var row = p
  if (!ok) {
    row = d.createElement('div')
    p.insertBefore(row, b)
    // Buttons right before the submit button join it.
    var prev = b.previousElementSibling
    row.appendChild(b)
    while (prev && prev.matches('button,input[type=button],input[type=reset]') && prev.nextSibling === row) {
      var pp = prev.previousElementSibling
      row.insertBefore(prev, row.firstChild)
      prev = pp
    }
  }
  row.classList.add('qf-actions')
}
/** A submit row is stuck while the page scrolls in its frame and the row is not at its own place. */
function qfStuckRows() {
  var rows = d.querySelectorAll('.qf-actions'), more = de.scrollHeight - innerHeight - (window.scrollY || 0), i, r
  for (i = 0; i < rows.length; i++) {
    r = rows[i].getBoundingClientRect()
    rows[i].toggleAttribute('data-qf-stuck', more > 2 && r.bottom >= innerHeight - 2 && r.top > 0)
  }
}
function qfPrimaryForm() {
  var fs = d.forms, i
  for (i = 0; i < fs.length; i++) if (qfSubmitOf(fs[i])) return fs[i]
  return null
}
var qfLastState = ''
function qfReportSubmit() {
  qfStuckRows()
  var form = qfPrimaryForm(), b = form && qfSubmitOf(form), r = b && b.getBoundingClientRect(), loose = false
  if (!form) { var f = fields(); loose = f.length > 0 }
  var can = !locked && !manual && (!!b || loose) && !(typeof qfStepsBlock === 'function' && qfStepsBlock(form))
  var m = { type: 'submit-state', can: can, top: r ? Math.round(r.top) : null, bottom: r ? Math.round(r.bottom) : null, label: b ? (b.textContent || b.value || 'Submit').trim().slice(0, 40) : 'Submit' }
  var k = JSON.stringify(m)
  if (k !== qfLastState) { qfLastState = k; send(m) }
}
var qfRq = 0
function qfReportSoon() { if (!qfRq) { qfRq = 1; requestAnimationFrame(function () { qfRq = 0; qfReportSubmit() }) } }
/** Submit asked for from the chat's bar. */
function qfRequestSubmit() {
  if (locked) return
  var form = qfPrimaryForm(), b = form && qfSubmitOf(form)
  if (form && form.__qfSteps && !form.__qfSteps.onReview()) { form.__qfSteps.forward(); return }
  if (form) { if (form.requestSubmit) form.requestSubmit(b); else b.click(); return }
  if (!qfValidate(d)) return
  post('submitted', qfCapture(fields())).catch(function () {})
}
// ---- start -------------------------------------------------------------------------------------
function qfEnhance() {
  if (qfStyled()) { de.classList.add('qf-f'); qfChoiceGroups(d) }
  qfMarkRequired(d)
  for (var i = 0; i < d.forms.length; i++) {
    var form = d.forms[i]
    if (!form.hasAttribute('data-qf-nv')) {
      form.setAttribute('data-qf-nv', form.noValidate ? 'own' : '')
      form.noValidate = true
    }
    if (qfStyled() && !qfOut(form)) qfActions(form)
  }
  if (typeof qfStepsSetup === 'function') qfStepsSetup()
  qfReportSoon()
}
var qfEnq = 0
function qfFormsStart() {
  if (typeof qfPageHeader === 'function') qfPageHeader()
  qfEnhance()
  if (typeof qfFitWide === 'function') qfFitWide()
  addEventListener('submit', function (e) {
    var form = e.target
    if (!form) return
    // A step-by-step form submits from its review step only; before it, submit means Next.
    if (typeof qfStepsBlock === 'function' && qfStepsBlock(form)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!locked) form.__qfSteps.forward()
      return
    }
    if (form.getAttribute('data-qf-nv') === 'own') return
    if (!qfValidate(form)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (form.__qfSteps) form.__qfSteps.reveal()
    }
  }, true)
  d.addEventListener('input', qfOnFix, true)
  d.addEventListener('change', qfOnFix, true)
  addEventListener('scroll', qfReportSoon, { passive: true })
  addEventListener('resize', qfReportSoon)
  addEventListener('qf:answer', qfReportSoon)
  if (window.MutationObserver)
    new MutationObserver(function () {
      if (qfEnq) return
      qfEnq = 1
      setTimeout(function () { qfEnq = 0; qfEnhance() }, 60)
    }).observe(d.body || de, { childList: true, subtree: true })
}
if (typeof QF_FORMS_EXPORT === 'function') QF_FORMS_EXPORT({ choiceStyle: qfChoiceStyle, choiceWide: qfChoiceWide })
