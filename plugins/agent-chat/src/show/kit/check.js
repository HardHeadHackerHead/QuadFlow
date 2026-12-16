/*
 * Layout check of a rendered page: one expression, evaluated inside the page's document by
 * `quadflow show snapshot` (sidecar/snapshot.ts, after the page settled) and by the GUI harness
 * test over the page test set (scripts/ui/agent-chat-pages.test.mjs). Returns
 *   { width, height, scrollWidth, problems: [{ code, message, hint }] }
 * with `height` the content height the chat would give the frame (before its 1600 px cap).
 */
(function () {
  var d = document, de = d.documentElement, b = d.body, W = innerWidth, out = []
  var h = Math.ceil(Math.max(de.getBoundingClientRect().height, b ? b.scrollHeight : 0))
  var sw = Math.max(de.scrollWidth, b ? b.scrollWidth : 0)
  function name(el) {
    var s = el.localName
    if (el.id) s += '#' + el.id
    else if (typeof el.className === 'string' && el.className.trim()) s += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
    return s
  }
  /** Is `el` inside something that clips or scrolls sideways (then its width is not the page's)? */
  function clipped(el) {
    for (var p = el.parentElement; p && p !== b && p !== de; p = p.parentElement) {
      var o = getComputedStyle(p).overflowX
      if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true
    }
    return false
  }
  if (sw > W + 1) {
    out.push({ code: 'render-overflow', message: 'The page is ' + sw + 'px wide in a ' + W + 'px frame: it scrolls sideways.', hint: 'Use fluid widths (%, flex, grid, max-width: 100%); let wide tables and code scroll in their own box (overflow-x: auto).' })
  }
  var all = b ? b.getElementsByTagName('*') : [], wide = [], i, el, r
  for (i = 0; i < all.length && wide.length < 6; i++) {
    el = all[i]
    if (el.closest('[data-qf-off]')) continue
    r = el.getBoundingClientRect()
    if (!r.width || !r.height || r.right <= W + 1) continue
    if (getComputedStyle(el).position === 'fixed' || clipped(el)) continue
    if (wide.some(function (w) { return w.contains(el) })) continue
    wide.push(el)
    out.push({ code: 'render-too-wide', message: '<' + name(el) + '> is ' + Math.round(r.width) + 'px wide and ends at ' + Math.round(r.right) + 'px, past the ' + W + 'px frame.', hint: 'Give it max-width: 100% (or a % / flex width); wrap long words with overflow-wrap: anywhere.' })
  }
  var errs = d.querySelectorAll('.qf-k-error')
  for (i = 0; i < errs.length && i < 5; i++) {
    out.push({ code: 'render-kit-error', message: (errs[i].parentElement ? '<' + errs[i].parentElement.localName + '>: ' : '') + errs[i].textContent.trim().slice(0, 200), hint: 'Check the component’s JSON data and attributes (quadflow show kit).' })
  }
  var imgs = d.images
  for (i = 0; i < imgs.length; i++) {
    if (imgs[i].complete && !imgs[i].naturalWidth && imgs[i].getAttribute('src')) {
      out.push({ code: 'render-broken-image', message: 'An image did not load: ' + String(imgs[i].getAttribute('src')).slice(0, 80), hint: 'Embed images as data: URLs; files and the network are not reachable from the page.' })
      break
    }
  }
  // Errors and blocked loads the page bridge recorded (page.ts: qf.errors).
  var pe = window.qf && window.qf.errors ? window.qf.errors : []
  for (i = 0; i < pe.length && i < 5; i++) {
    var blocked = /^Blocked|^Failed to load/.test(pe[i])
    out.push({ code: blocked ? 'render-blocked' : 'render-error', message: pe[i], hint: blocked ? 'Inline it (data: URL, <style>, <script>): pages cannot load files or reach the network.' : 'Fix the script error (it may leave the page half-built).' })
  }
  if (h > 1600) out.push({ code: 'render-tall', message: 'The page is ' + h + 'px tall; the chat shows 1600px of it and the rest scrolls inside the card.', hint: 'Put details in <details> or qf-tabs, or split it into steps.' })
  return { width: W, height: h, scrollWidth: sw, problems: out }
})()
