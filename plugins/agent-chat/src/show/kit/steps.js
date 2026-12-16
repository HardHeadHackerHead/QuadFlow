/*
 * Step-by-step forms (injected with forms.js inside the page bridge: d, de, send, soon, post,
 * fields, qfCapture, locked and the forms.js helpers are in scope).
 *
 * A <form> with three or more questions shows one question at a time: a progress bar, Back /
 * Next, and a last step that reviews every answer (with Edit links) before Submit. A question is a
 * fieldset, a <qf-question>, a named kit input (<qf-rank name=…>), a label with its field, a
 * choice group or any block holding named fields; headings and text before a question belong to
 * it. data-qf-step on elements marks the steps explicitly. Opt out: <form data-qf-steps="off">;
 * force (also for one or two questions): data-qf-steps="on".
 *
 * Every field stays in the form (hidden steps are display:none), so drafts, restore, validation
 * and the answer work as before. Next checks the step's required fields; a submit that fails
 * opens the step with the problem. An answered (locked) page shows the review, read-only;
 * "Change answer" brings back the Edit links. Enter goes to the next step (not in a textarea).
 */
var QF_STEP_FIELD = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea'
function qfIsKitField(el) { return el.localName.indexOf('qf-') === 0 && el.hasAttribute('name') }
function qfHasField(el) {
  if (el.querySelector(QF_STEP_FIELD)) return true
  var k = el.querySelectorAll('[name]'), i
  for (i = 0; i < k.length; i++) if (qfIsKitField(k[i])) return true
  return false
}
function qfIsQuestion(el) {
  if (el.matches('.qf-actions,.qf-steps-head,.qf-review,script,style,template,input[type=hidden],button')) return false
  if (el.hasAttribute('data-qf-step')) return true
  if (el.localName === 'qf-question' || qfIsKitField(el)) return true
  if (el.matches(QF_STEP_FIELD)) return true
  if (/^H[1-6]$/.test(el.tagName)) return false
  return qfHasField(el)
}
/** Is `el` a plain wrapper of several questions (to look inside)? */
function qfIsWrapper(el) {
  if (!/^(DIV|SECTION|MAIN|ARTICLE)$/.test(el.tagName) || el.classList.contains('qf-choices')) return false
  var n = 0
  for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (qfIsQuestion(c)) n++
  return n > 1
}
/** The questions of a form: [{ q, members: [elements shown with it] }], and the intro shown on every step. */
function qfStepUnits(form) {
  var explicit = [].filter.call(form.querySelectorAll('[data-qf-step]'), function (e) { return !e.parentNode.closest('[data-qf-step]') })
  if (explicit.length) return { intro: [], explicit: true, list: explicit.map(function (e) { return { q: e, members: [e] } }) }
  var root = form, kids, qs, guard = 0
  for (;;) {
    // The submit row (or a wrapper around it) is not part of any step.
    kids = [].filter.call(root.children, function (c) { return !c.matches('.qf-actions,script,style,template,input[type=hidden]') && !c.querySelector('.qf-actions') })
    qs = kids.filter(qfIsQuestion)
    if (qs.length === 1 && qfIsWrapper(qs[0]) && guard++ < 4) { root = qs[0]; continue }
    break
  }
  var list = [], lead = [], intro = [], i, c
  for (i = 0; i < kids.length; i++) {
    c = kids[i]
    if (qs.indexOf(c) >= 0) { list.push({ q: c, members: lead.concat([c]) }); lead = [] }
    else if (c.tagName !== 'BUTTON') lead.push(c)
  }
  if (list.length && lead.length) list[list.length - 1].members = list[list.length - 1].members.concat(lead)
  // Text before the first question that starts with a page heading is the form's intro (always
  // shown); the element right before a question without its own title stays its title.
  if (list.length) {
    var first = list[0], before = first.members.slice(0, -1)
    if (before.length && /^H[12]$/.test(before[0].tagName)) {
      var keep = qfOwnTitle(first.q) ? 0 : 1
      intro = before.slice(0, before.length - keep)
      first.members = first.members.slice(intro.length)
    }
  }
  return { intro: intro, list: list }
}
function qfText(el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : '' }
/** A label's own words (no field, options or description). */
function qfLabelWords(l) {
  var c = l.cloneNode(true), x = c.querySelectorAll('input,select,textarea,.qf-desc,small,[data-qf-preview],.qf-err'), i
  for (i = 0; i < x.length; i++) x[i].remove()
  return qfText(c)
}
function qfOwnTitle(q) {
  if (q.localName === 'qf-question') return q.getAttribute('title') || ''
  if (q.tagName === 'FIELDSET') return qfText(q.querySelector('legend'))
  if (q.tagName === 'LABEL') return qfLabelWords(q)
  var h = q.querySelector(':scope > legend, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > label')
  if (h && !h.querySelector('input[type=radio],input[type=checkbox]')) return h.tagName === 'LABEL' ? qfLabelWords(h) : qfText(h)
  return ''
}
function qfUnitTitle(u, n) {
  var t = qfOwnTitle(u.q), i, m
  for (i = u.members.indexOf(u.q) - 1; !t && i >= 0; i--) {
    m = u.members[i]
    if (!qfHasField(m) && qfText(m).length && qfText(m).length < 160) t = m.tagName === 'LABEL' ? qfLabelWords(m) : qfText(m)
  }
  if (!t && u.q.getAttribute('name')) t = u.q.getAttribute('name').replace(/[-_]+/g, ' ')
  t = t.replace(/[:*\s]+$/, '')
  return t ? (t.length > 120 ? t.slice(0, 117) + '…' : t) : 'Question ' + n
}

// ---- answers in words (the review) ---------------------------------------------------------------
/** A JSON value in words: arrays joined, objects as "key: value". */
function qfJsonWords(v) {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v)) return v.map(qfJsonWords).filter(Boolean).join(', ')
  return Object.keys(v).map(function (k) { var w = qfJsonWords(v[k]); return w ? k + ': ' + w : '' }).filter(Boolean).join('; ')
}
/** The fields of a step, grouped by name: [{ name, label, words }]. */
function qfUnitAnswers(u) {
  var out = [], byName = {}, i, j, m, f, list
  for (i = 0; i < u.members.length; i++) {
    m = u.members[i]
    var kits = qfIsKitField(m) ? [m] : [].filter.call(m.querySelectorAll('[name]'), qfIsKitField)
    for (j = 0; j < kits.length; j++) {
      var k = kits[j], v = k.value
      var words = typeof k.qfSummary === 'function' ? k.qfSummary() : qfJsonWords(v)
      out.push({ name: k.getAttribute('name'), label: k.getAttribute('title') || k.getAttribute('label') || '', words: words })
    }
    list = m.matches(QF_STEP_FIELD) ? [m] : m.querySelectorAll(QF_STEP_FIELD)
    for (j = 0; j < list.length; j++) {
      f = list[j]
      if (!f.name || f.closest('[data-qf-kit]')) continue
      if (!byName[f.name]) { byName[f.name] = { name: f.name, fields: [] }; out.push(byName[f.name]) }
      byName[f.name].fields.push(f)
    }
  }
  return out.map(function (g) {
    if (!g.fields) return g
    var f0 = g.fields[0], t = f0.type, words = '', label = ''
    if (t === 'radio' || t === 'checkbox') {
      var on = g.fields.filter(function (x) { return x.checked }).map(function (x) { var l = qfLabelOf(x); return (l && qfLabelWords(l)) || x.value })
      if (t === 'checkbox' && g.fields.length === 1) { words = f0.checked ? 'Yes' : 'No'; label = qfLabelOf(f0) ? qfLabelWords(qfLabelOf(f0)) : '' }
      else words = on.length > 1 ? on.map(function (w) { return '• ' + w }).join(String.fromCharCode(10)) : on.join('')
    } else {
      label = qfLabelOf(f0) ? qfLabelWords(qfLabelOf(f0)) : f0.getAttribute('aria-label') || f0.placeholder || ''
      words = g.fields.map(function (x) {
        if (x.tagName === 'SELECT') return [].filter.call(x.options, function (o) { return o.selected && o.value !== '' }).map(function (o) { return o.text.trim() }).join(', ')
        return String(x.value || '').trim()
      }).filter(Boolean).join(', ')
    }
    return { name: g.name, label: label, words: words }
  })
}

// ---- the stepper ---------------------------------------------------------------------------------
var qfSteppers = []
function qfStepsMode(form) {
  if (!form.hasAttribute('data-qf-steps')) return 'auto'
  var a = (form.getAttribute('data-qf-steps') || 'on').toLowerCase()
  return a === 'off' || a === 'false' || a === 'none' || a === 'no' ? 'off' : 'on'
}
function qfButton(cls, text) {
  var b = d.createElement('button')
  b.type = 'button'
  b.className = cls
  b.textContent = text
  return b
}
var QF_SIMPLE = { text: 1, email: 1, number: 1, date: 1, time: 1, 'datetime-local': 1, month: 1, week: 1, url: 1, tel: 1, search: 1, color: 1, range: 1, checkbox: 1 }
/** A one-line question: one short field (text, number, date, a select…) in a label or on its own. */
function qfIsSimple(u) {
  if (u.q.tagName === 'FIELDSET' || u.q.localName.indexOf('qf-') === 0 || u.q.hasAttribute('data-qf-step')) return false
  var f = u.q.matches(QF_STEP_FIELD) ? [u.q] : [].slice.call(u.q.querySelectorAll(QF_STEP_FIELD))
  if (f.length !== 1 || qfHasField(u.q) && u.q.querySelector('[data-qf-kit]')) return false
  return f[0].tagName === 'SELECT' || (f[0].tagName === 'INPUT' && !!QF_SIMPLE[(f[0].getAttribute('type') || 'text').toLowerCase()])
}
/**
 * Steps from questions: each question its own step, except that runs of one-line questions
 * (`simple[i]`) share a step, at most `max` together. Returns arrays of question indexes.
 */
function qfPages(simple, max) {
  var out = [], i
  for (i = 0; i < simple.length; i++) {
    var last = out[out.length - 1]
    if (simple[i] && last && last.simple && last.q.length < max) last.q.push(i)
    else out.push({ simple: !!simple[i], q: [i] })
  }
  return out.map(function (p) { return p.q })
}
function qfSteps(form) {
  if (form.__qfSteps || form.hasAttribute('data-qf-steps-checked')) return
  var mode = qfStepsMode(form)
  if (mode === 'off' || !qfStyled() || qfOut(form)) return
  var units = qfStepUnits(form), list = units.list
  var pages = units.explicit ? list.map(function (_, i) { return [i] }) : qfPages(list.map(qfIsSimple), 4)
  if (pages.length < (mode === 'on' || units.explicit ? 1 : 3)) {
    // Questions can still appear later (kit elements, page scripts): check again then.
    if (list.length) form.setAttribute('data-qf-steps-checked', '')
    return
  }
  var N = pages.length, pageOf = []
  pages.forEach(function (p, i) { p.forEach(function (q) { pageOf[q] = i }) })
  var S = { form: form, list: list, pages: pages, cur: 0, furthest: 0, returnTo: false, user: false }
  form.__qfSteps = S
  qfSteppers.push(S)
  // A page updated in place (`quadflow show update`) reopens at the step the user was on.
  var want = typeof INIT !== 'undefined' && INIT.steps ? INIT.steps[qfSteppers.length - 1] : null
  if (typeof want === 'number' && want > 0) { S.cur = Math.min(N, want); S.furthest = S.cur; S.user = true }
  form.classList.add('qf-stepped')
  list.forEach(function (u, i) { u.members.forEach(function (m) { m.setAttribute('data-qf-step-of', String(pageOf[i])) }) })

  // Progress (after the intro), review, and the navigation in the submit row.
  var head = d.createElement('div'), bar = d.createElement('div'), count = d.createElement('span')
  head.className = 'qf-steps-head'
  bar.className = 'qf-steps-bar'
  bar.setAttribute('role', 'list')
  count.className = 'qf-steps-count'
  count.setAttribute('aria-live', 'polite')
  head.appendChild(count)
  head.appendChild(bar)
  var segs = []
  for (var i = 0; i <= N; i++) (function (i) {
    var s = qfButton('qf-steps-seg', '')
    s.setAttribute('role', 'listitem')
    s.setAttribute('aria-label', i < N ? 'Step ' + (i + 1) : 'Review')
    s.addEventListener('click', function () { if (!s.disabled) go(i, true) })
    segs.push(s)
    bar.appendChild(s)
  })(i)
  var firstQ = list[0].members[0]
  firstQ.parentNode.insertBefore(head, firstQ)

  var row = form.querySelector('.qf-actions')
  if (!row || !form.contains(row)) {
    row = d.createElement('div')
    row.className = 'qf-actions'
    var sb = d.createElement('button')
    sb.type = 'submit'
    sb.textContent = 'Submit'
    row.appendChild(sb)
    form.appendChild(row)
  }
  var review = d.createElement('section')
  review.className = 'qf-review'
  review.setAttribute('aria-label', 'Review your answers')
  row.parentNode.insertBefore(review, row)
  var own = [].slice.call(row.children)
  own.forEach(function (b) { b.setAttribute('data-qf-review-only', '') })
  var back = qfButton('qf-steps-back qf-ghost', '‹ Back'), next = qfButton('qf-steps-next qf-primary', 'Next ›')
  row.insertBefore(back, row.firstChild)
  row.appendChild(next)
  row.classList.add('qf-steps-nav')
  back.addEventListener('click', function () { go(S.cur - 1, true) })
  next.addEventListener('click', function () { forward() })
  S.onReview = function () { return S.cur >= N }

  function title(q) { return qfUnitTitle(list[q], q + 1) }
  function pageTitle(i) { return pages[i].map(title).join(' · ') }
  function stepFields(i) {
    var out = []
    pages[i].forEach(function (q) {
      list[q].members.forEach(function (m) {
        if (m.matches('input,select,textarea')) out.push(m)
        else out.push.apply(out, m.querySelectorAll('input,select,textarea'))
      })
    })
    return out
  }
  function stepValid(i, quiet) { return qfValidateFields(stepFields(i), form, !!quiet) }
  function hasValue(i) {
    return pages[i].some(function (q) { return qfUnitAnswers(list[q]).some(function (a) { return a.words && a.words !== 'No' }) })
  }
  function forward() {
    S.user = true
    if (S.cur < N && !locked && !stepValid(S.cur)) return
    go(S.returnTo ? N : S.cur + 1, true)
  }
  function fillReview() {
    review.textContent = ''
    var h = d.createElement('div')
    h.className = 'qf-review-h'
    h.textContent = locked ? 'Your answers' : 'Review your answers'
    review.appendChild(h)
    var dl = d.createElement('dl')
    dl.className = 'qf-review-list'
    list.forEach(function (u, q) {
      var dt = d.createElement('dt'), dd = d.createElement('dd'), a = qfUnitAnswers(u)
      var t = d.createElement('span')
      t.textContent = title(q)
      dt.appendChild(t)
      if (!locked) {
        var e = qfButton('qf-review-edit qf-ghost', 'Edit')
        e.setAttribute('aria-label', 'Edit: ' + title(q))
        e.addEventListener('click', function () { S.returnTo = true; go(pageOf[q], true) })
        dt.appendChild(e)
      }
      var filled = a.filter(function (x) { return x.words })
      if (!filled.length) {
        var none = d.createElement('span')
        none.className = 'qf-review-none'
        none.textContent = 'Not answered'
        dd.appendChild(none)
      } else filled.forEach(function (x) {
        var p = d.createElement('div')
        if (filled.length > 1 && x.label) {
          var b = d.createElement('span')
          b.className = 'qf-review-k'
          b.textContent = x.label.replace(/[:*\s]+$/, '') + ': '
          p.appendChild(b)
        }
        p.appendChild(d.createTextNode(x.words.length > 600 ? x.words.slice(0, 597) + '…' : x.words))
        dd.appendChild(p)
      })
      dl.appendChild(dt)
      dl.appendChild(dd)
    })
    review.appendChild(dl)
  }
  function go(i, byUser) {
    i = Math.max(0, Math.min(N, i))
    if (byUser) S.user = true
    if (i > S.furthest) S.furthest = i
    if (i >= N) S.returnTo = false
    S.cur = i
    paint()
    if (typeof send === 'function') send({ type: 'steps', steps: qfSteppers.map(function (x) { return x.cur }) })
    if (byUser) {
      var t = null
      if (i < N) {
        var f = stepFields(i).filter(function (x) { return x.type !== 'hidden' && !x.disabled })
        t = f[0] || null
        if (!t) pages[i].some(function (q) { return list[q].members.some(function (m) { return (t = m.querySelector('[role=radio],[role=checkbox],button,[tabindex]')) }) })
      }
      try { (t || head).focus({ preventScroll: true }) } catch (e) {}
      var r = head.getBoundingClientRect(), rb = row.getBoundingClientRect()
      if (r.top < 0) window.scrollBy(0, r.top - 8)
      send({ type: 'reveal', top: Math.round(r.top + scrollY), bottom: Math.round(rb.bottom + scrollY) })
    }
  }
  function paint() {
    var onReview = S.cur >= N, n = list.length
    list.forEach(function (u, q) { u.members.forEach(function (m) { m.toggleAttribute('data-qf-off', pageOf[q] !== S.cur) }) })
    review.toggleAttribute('data-qf-off', !onReview)
    if (onReview) fillReview()
    own.forEach(function (b) { b.toggleAttribute('data-qf-off', !onReview) })
    back.toggleAttribute('data-qf-off', S.cur === 0 || locked)
    next.toggleAttribute('data-qf-off', onReview || locked)
    next.textContent = S.returnTo ? 'Back to review ›' : S.cur === N - 1 ? 'Review ›' : 'Next ›'
    var qs = n + (n === 1 ? ' question' : ' questions')
    count.textContent = onReview ? (locked ? 'Answered · ' : 'Review · ') + qs : 'Step ' + (S.cur + 1) + ' of ' + N
    segs.forEach(function (s, i) {
      s.disabled = locked || i > S.furthest
      s.toggleAttribute('data-qf-done', i < S.cur || (onReview && i < N) || (i < N && i <= S.furthest && i !== S.cur && hasValue(i)))
      s.toggleAttribute('data-qf-cur', i === S.cur)
      s.title = i < N ? (i + 1) + '. ' + pageTitle(i) : 'Review'
    })
    form.setAttribute('data-qf-step', onReview ? 'review' : String(S.cur + 1))
    if (typeof qfFitSoon === 'function') qfFitSoon()
    qfReportSoon()
    soon()
  }
  /** Where to start after a restored draft: the first step that is missing something. */
  function resume() {
    var i, last = -1
    for (i = 0; i < N; i++) {
      if (!stepValid(i, true)) return i
      if (hasValue(i)) last = i
    }
    return last + 1
  }
  S.go = go
  S.forward = forward
  S.resume = function () {
    if (S.user) return
    var i = locked ? N : resume()
    S.furthest = Math.max(S.furthest, i)
    go(i, false)
  }
  S.paint = paint
  /** A submit that failed validation: open the step of the first problem. */
  S.reveal = function () {
    var bad = form.querySelector('[data-qf-invalid],[aria-invalid=true]'), at = bad && bad.closest('[data-qf-step-of]')
    if (!at) return
    go(Number(at.getAttribute('data-qf-step-of')), true)
    stepValid(S.cur)
  }
  form.addEventListener('keydown', function (e) {
    var t = e.target
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || S.cur >= N || locked) return
    if (!t || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.isContentEditable || (t.type && /^(submit|button|reset)$/.test(t.type))) return
    if (t.closest && t.closest('[data-qf-kit]') && t.tagName !== 'INPUT') return
    e.preventDefault()
    forward()
  })
  // Once the user works in the form, restored answers never move it to another step.
  var touched = function () { if (!locked) S.user = true }
  form.addEventListener('input', touched, true)
  form.addEventListener('pointerdown', touched, true)
  form.addEventListener('change', function () { if (S.cur >= N) fillReview() })
  paint()
}
/** Is the form showing a question rather than its review (submit goes to the next step)? */
function qfStepsBlock(form) { var S = form && form.__qfSteps; return !!S && !S.onReview() }
function qfStepsSetup() {
  for (var i = 0; i < d.forms.length; i++) qfSteps(d.forms[i])
}
if (typeof QF_STEPS_EXPORT === 'function') QF_STEPS_EXPORT({ jsonWords: qfJsonWords, stepsMode: qfStepsMode, pages: qfPages })
if (typeof addEventListener === 'function') {
addEventListener('qf:lock', function () { for (var i = 0; i < qfSteppers.length; i++) { var S = qfSteppers[i]; if (locked) { S.user = false; S.resume() } else if (S.onReview()) S.paint() } })
// Only a saved draft / answer moves the form on; a fresh page (no answer yet) starts at step 1.
addEventListener('qf:answer', function (e) { if (!e.detail || e.detail.data == null) return; for (var i = 0; i < qfSteppers.length; i++) qfSteppers[i].resume() })
addEventListener('qf:edit', function () { for (var i = 0; i < qfSteppers.length; i++) qfSteppers[i].go(1e9, false) })
// Components finish rendering after the forms start: a review shown by then is written again.
addEventListener('load', function () { for (var i = 0; i < qfSteppers.length; i++) if (qfSteppers[i].onReview()) qfSteppers[i].paint() })
}
