/**
 * The document the Styled view of an HTML report shows: Snitch's page as written, with a few
 * things put first in its `<head>`: a strict Content-Security-Policy (no network at all), the app's
 * light/dark mode as a zero-specificity `color-scheme`, and a small script that gives the page an
 * in-memory localStorage / sessionStorage (the frame has an opaque origin, where the real ones
 * throw), scrolls `#anchor` links inside the frame (below a sticky header) and hands every other link to the tile instead
 * of following it. Pure and DOM-free (unit-tested in `test/html.test.ts`).
 *
 * The frame is `assets/report-frame.html` (sandbox="allow-scripts", never allow-same-origin): a
 * `srcdoc` frame would inherit the app's CSP, which blocks inline scripts, so the page's own
 * script (Snitch's text-size toggle) and ours would not run. The frame page has the same policy
 * as below and `document.write`s the document the tile posts.
 *
 * Messages (all `{ __qfSnitch: 1, type, … }`):
 *   frame → tile   `ready`              the frame page listens
 *   tile → frame   `load`   { html }     the frame writes it (once)
 *   page → tile    `shown`              the report's DOM is there (the tile then shows the frame)
 *   page → tile    `link`   { href }     a link to somewhere else was clicked (not followed)
 */

export type ThemeMode = 'dark' | 'light'

/** Nothing leaves the frame: inline styles and scripts, `data:` images and fonts, nothing else. */
export const REPORT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"

/** The script that runs before the page's own (see the module comment). */
export const BRIDGE_SCRIPT = `(function(){
var w=window,d=document;
function mem(){var s=Object.create(null);return{
get length(){return Object.keys(s).length},
key:function(i){var k=Object.keys(s);return i>=0&&i<k.length?k[i]:null},
getItem:function(k){k=String(k);return k in s?s[k]:null},
setItem:function(k,v){s[String(k)]=String(v)},
removeItem:function(k){delete s[String(k)]},
clear:function(){s=Object.create(null)}}}
['localStorage','sessionStorage'].forEach(function(n){var ok=false;try{ok=!!w[n]}catch(e){}
if(!ok){try{Object.defineProperty(w,n,{value:mem(),configurable:true,enumerable:true})}catch(e){}}});
function under(el){var t=d.elementFromPoint(w.innerWidth/2,1);
for(;t&&t!==d.body&&t!==d.documentElement;t=t.parentElement){var p=getComputedStyle(t).position;
if(p==='sticky'||p==='fixed'){var b=t.getBoundingClientRect().bottom;if(b>0&&b<w.innerHeight/2&&!t.contains(el))w.scrollBy(0,-b);return}}}
function send(m){m.__qfSnitch=1;try{parent.postMessage(m,'*')}catch(e){}}
d.addEventListener('click',function(e){var t=e.target,a=t&&t.closest?t.closest('a[href]'):null;if(!a)return;
var h=a.getAttribute('href')||'';e.preventDefault();
if(h.charAt(0)==='#'){var id=h.slice(1);try{id=decodeURIComponent(id)}catch(x){}
var el=id?(d.getElementById(id)||d.getElementsByName(id)[0]):null;
if(el){el.scrollIntoView({block:'start'});under(el)}else if(!id||id==='top')w.scrollTo(0,0);return}
send({type:'link',href:a.href})},true);
d.addEventListener('submit',function(e){e.preventDefault()},true);
function shown(){send({type:'shown'})}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',shown);else shown();
})();`

/** What goes first in the `<head>`. */
export function headInjection(mode: ThemeMode): string {
  return (
    `<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">` +
    `<meta name="referrer" content="no-referrer">` +
    `<style id="qf-snitch-scheme">:where(html){color-scheme:${mode}}</style>` +
    `<script>${BRIDGE_SCRIPT}</script>`
  )
}

/**
 * The full document for the frame: the injection right after `<head>` (or in a new `<head>` after
 * `<html>`); a fragment is wrapped in a document. A missing doctype is added (no quirks mode).
 */
export function buildReportDoc(html: string, mode: ThemeMode): string {
  const inject = headInjection(mode)
  const body = html.replace(/^﻿/, '')
  const doctype = /^\s*<!doctype/i.test(body) ? '' : '<!doctype html>\n'
  const head = /<head(?:\s[^>]*)?>/i.exec(body)
  if (head) return doctype + body.slice(0, head.index + head[0].length) + inject + body.slice(head.index + head[0].length)
  const root = /<html(?:\s[^>]*)?>/i.exec(body)
  if (root) return doctype + body.slice(0, root.index + root[0].length) + `<head>${inject}</head>` + body.slice(root.index + root[0].length)
  return `<!doctype html>\n<html><head>${inject}</head><body>\n${body}\n</body></html>`
}

export type FrameMessage = { type: 'ready' } | { type: 'shown' } | { type: 'link'; href: string }

/** A message from the frame, or `null` when it is not one of ours. */
export function readFrameMessage(data: unknown): FrameMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const m = data as Record<string, unknown>
  if (m.__qfSnitch !== 1) return null
  if (m.type === 'ready' || m.type === 'shown') return { type: m.type }
  if (m.type === 'link' && typeof m.href === 'string') return { type: 'link', href: m.href }
  return null
}

/** A link from a report that may be opened in the browser (http, https, mailto), or `null`. */
export function externalUrl(href: string): string | null {
  let u: URL
  try {
    u = new URL(href)
  } catch {
    return null
  }
  return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null
}

/** `1536` → `1.5 KB`, `5_400_000` → `5.1 MB`. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(/\.0$/, '')} KB`
  return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`
}
