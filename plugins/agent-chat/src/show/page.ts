/**
 * The document an HTML card shows: the agent's page plus, at the very start of its `<head>`, the
 * theme contract (CSS variables, `data-theme`, a low-specificity base style) and a small script
 * that reports the content height to the chat, keeps the theme current and stops links from
 * navigating the frame. Pure and DOM-free (unit-tested in `test/show.test.ts`).
 *
 * Messages (all `{ __qfRender: 1, type, … }`):
 *   frame page → chat  `ready`              the frame page (assets/render-frame.html) is listening
 *   chat → frame page  `load`   { html }     the frame page `document.write`s it (once)
 *   page → chat        `height` { h }        content height in CSS px
 *   chat → page        `theme`  { css, mode } new theme variables
 *   page → chat        `link`   { href }     a link was clicked (not followed)
 *   page → chat        `uses-answers`       the page collects input (a form, or `qf.*` was used)
 *   page → chat        `answer-save` { req, status, data }   save a draft / submit / skip
 *   chat → page        `answer-ack`  { req, ok, error?, answer? }
 *   chat → page        `answer` { answer, editing }   the saved answer changed (another view, Edit answer)
 *   chat → page        `edit`                the user clicked Change answer
 *   page → chat        `scroll` { y }        the page's scroll position (restored after a remount)
 *   page → chat        `submit-state` { can, top, bottom, label }   the page's submit button (frame
 *                                            viewport coordinates; null when it has none)
 *   chat → page        `request-submit`      Submit in the chat's bar (the page's own is out of view)
 *   page → chat        `reveal` { top, bottom }   bring this part of the page into view (an error)
 *   chat → page        `data`   { data }     new data pushed with `quadflow show data` (`qf:data`)
 *   page → chat        `steps`  { steps }    the step each step-by-step form shows (restored after
 *                                            `quadflow show update` reloads the page)
 *   page → chat        `escape`              Esc was pressed in the page (and not handled by it): an
 *                                            expanded or fullscreen view closes
 *   page → chat        `pip`    { r }        the part a pinned thumbnail shows: the box of the
 *                                            first `[data-qf-pip]` element ([top, left, width,
 *                                            height], document px) or null (the top of the page)
 */

import { MAX_ANSWER_BYTES } from './answer.ts'
import { FORM_HELPERS_JS } from './form.ts'

export type ThemeMode = 'dark' | 'light'

/** Chat tokens the page gets (resolved CSS colors / font lists). */
export interface ThemeTokens {
  bg: string
  surface: string
  text: string
  muted: string
  border: string
  accent: string
  font: string
  mono: string
}

/** Categorical series colors, distinct and readable on the matching background. */
/** Categorical series colors (blue, orange, aqua, yellow, magenta, green, violet, red), stepped
 *  per mode and validated for color-vision deficiencies against the chat's surfaces. */
export const SERIES: Record<ThemeMode, string[]> = {
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
}
const STATUS: Record<ThemeMode, { good: string; bad: string; warn: string }> = {
  dark: { good: '#3ecf8e', bad: '#f87171', warn: '#f5a524' },
  light: { good: '#059669', bad: '#dc2626', warn: '#d97706' },
}

/** Fallback tokens (used until the chat's are read, and in tests). */
export const DEFAULT_TOKENS: Record<ThemeMode, ThemeTokens> = {
  dark: {
    bg: 'rgb(33 33 37)',
    surface: 'rgb(30 30 34)',
    text: 'rgb(233 233 236)',
    muted: 'rgb(148 148 158)',
    border: 'rgb(50 50 56)',
    accent: 'rgb(124 108 242)',
    font: 'system-ui, sans-serif',
    mono: 'ui-monospace, monospace',
  },
  light: {
    bg: 'rgb(255 255 255)',
    surface: 'rgb(244 244 242)',
    text: 'rgb(30 30 34)',
    muted: 'rgb(108 108 116)',
    border: 'rgb(228 228 224)',
    accent: 'rgb(91 76 224)',
    font: 'system-ui, sans-serif',
    mono: 'ui-monospace, monospace',
  },
}

/** A host token (`r g b` triplet, or any CSS color) as a CSS color; '' when empty. */
export function cssColor(v: string): string {
  const s = v.trim()
  if (/^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/.test(s)) return `rgb(${s})`
  return s
}

/** Characters a value may not carry into the `<style>` block. */
const safe = (v: string) => v.replace(/[<>{};\\]/g, '').slice(0, 300)

/** The `:root` variables of the theme contract (documented in docs/show.md). */
export function themeCss(mode: ThemeMode, t: ThemeTokens): string {
  const s = STATUS[mode]
  const vars: [string, string][] = [
    ['--qf-bg', t.bg],
    ['--qf-surface', t.surface],
    ['--qf-text', t.text],
    ['--qf-muted', t.muted],
    ['--qf-border', t.border],
    ['--qf-accent', t.accent],
    ['--qf-good', s.good],
    ['--qf-bad', s.bad],
    ['--qf-warn', s.warn],
    ['--qf-font', t.font],
    ['--qf-mono', t.mono],
    ...SERIES[mode].map((c, i): [string, string] => [`--qf-series-${i + 1}`, c]),
  ]
  return `:root{color-scheme:${mode};${vars.map(([k, v]) => `${k}:${safe(v)}`).join(';')}}`
}

/** Defaults the page's own CSS overrides (`:where` keeps their specificity at zero). */
export const BASE_CSS =
  ':where(html){background:var(--qf-bg);color:var(--qf-text);font-family:var(--qf-font);font-size:14px;line-height:1.5}' +
  ':where(body){margin:0;padding:16px;overflow-wrap:break-word}' +
  ':where(img,video,canvas){max-width:100%;height:auto}' +
  ':where(svg){max-width:100%}' +
  ':where(code,pre,kbd,samp){font-family:var(--qf-mono)}' +
  ':where(a){color:var(--qf-accent)}' +
  ':where(table){border-collapse:collapse}' +
  ':where(th,td){border-bottom:1px solid var(--qf-border);padding:6px 10px;text-align:left}' +
  ':where(th){color:var(--qf-muted);font-weight:600}'

/** What the page starts with: its saved answer, whether it is being edited, its scroll position. */
export interface PageInit {
  answer: PageAnswer | null
  /** The user clicked Edit answer: a submitted / skipped answer is open for changes. */
  editing: boolean
  scrollY: number
  /** Answers cannot be saved here (e.g. a worktree page on an older QuadFlow): the reason. */
  readOnly: string | null
  /** Data pushed with `quadflow show data` (`qf.data`). */
  data?: unknown
  /** The step each step-by-step form showed before an update reloaded the page. */
  steps?: number[] | null
}
/** `qf.answer` inside the page. */
export interface PageAnswer {
  status: 'draft' | 'submitted' | 'declined'
  revision: number
  data: unknown
}

export const NO_INIT: PageInit = { answer: null, editing: false, scrollY: 0, readOnly: null }

/** JSON that is safe inside an inline `<script>` (no `</script>`, no U+2028/9 surprises). */
export const scriptJson = (v: unknown): string =>
  JSON.stringify(v ?? null)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

/**
 * The injected script (runs first in the page's `<head>`). `maxHeight` caps the reported height.
 *
 * Besides height, theme and links it gives the page the answer API (docs/show.md):
 * `qf.answer`, `qf.save(data)` (draft), `qf.submit(data)`, `qf.skip()` (each a Promise), the
 * `qf:answer` event (restored on load, changed later) and `qf:edit` (the user clicked Edit
 * answer). A page that never calls `qf.save` gets its named form fields saved as a draft on every
 * change, a plain `<form>` submit sends them as the answer, and they are filled in again on load.
 */
/** Code and styles injected into every page (src/show/kit/; given by the chat, empty in tests). */
export interface PageAssets {
  /** forms.css: the default form look, required marks, errors. */
  formsCss: string
  /** forms.js: choice styles, validation, the submit row (runs inside the bridge). */
  formsJs: string
  /** kit.css / kit JS: the <qf-…> components (only for pages that use them). */
  kitCss: string
  kitJs: string
}
export const NO_ASSETS: PageAssets = { formsCss: '', formsJs: '', kitCss: '', kitJs: '' }

/** Does the page use the component kit (a `<qf-…>` element, or `qf.ui`)? */
export const usesKit = (html: string): boolean => /<qf-[a-z]|qf\.ui\b|createElement\(\s*['"`]qf-/i.test(html)

export function bridgeScript(mode: ThemeMode, maxHeight: number, init: PageInit = NO_INIT, formsJs = ''): string {
  return `(function(){
var d=document,de=d.documentElement,P=parent,last=-1,q=0,INIT=${scriptJson(init)},MAXB=${MAX_ANSWER_BYTES};
de.setAttribute('data-theme',${JSON.stringify(mode)});
function send(m){m.__qfRender=1;try{P.postMessage(m,'*')}catch(e){}}
var errs=[];function noteErr(m){m=String(m).slice(0,300);if(/ResizeObserver loop/.test(m)||errs.indexOf(m)>=0||errs.length>=20)return;errs.push(m)}
addEventListener('error',function(e){var t=e.target;if(t&&t!==window&&t.tagName)noteErr('Failed to load <'+t.tagName.toLowerCase()+'> '+(t.currentSrc||t.src||t.href||''));else noteErr(e.message||'Script error')},true);
addEventListener('unhandledrejection',function(e){var r=e.reason;noteErr('Unhandled rejection: '+(r&&r.message?r.message:r))});
addEventListener('securitypolicyviolation',function(e){noteErr('Blocked by the page policy ('+e.effectiveDirective+'): '+(e.blockedURI||'inline'))});
var pipLast='';function pipRegion(){var e=d.querySelector('[data-qf-pip]'),r,k;if(e){r=e.getBoundingClientRect();k=[Math.round(r.top+(window.scrollY||0)),Math.round(r.left+(window.scrollX||0)),Math.round(r.width),Math.round(r.height)]}else k=null;
var s=JSON.stringify(k);if(s!==pipLast){pipLast=s;send({type:'pip',r:k})}}
function measure(){q=0;var b=d.body,h=Math.ceil(Math.max(de.getBoundingClientRect().height,b?b.scrollHeight:0));
if(h>${maxHeight})h=${maxHeight};if(h!==last){last=h;send({type:'height',h:h})}pipRegion()}
function soon(){if(!q){q=1;requestAnimationFrame(measure)}}
function qfAt(o,p){if(!p)return o;var k=String(p).split('.'),i;for(i=0;i<k.length;i++){if(o==null||typeof o!=='object')return undefined;o=o[k[i]]}return o}
function bindData(){var l=d.querySelectorAll('[data-qf-text]'),i,v;for(i=0;i<l.length;i++){v=qfAt(window.qf.data,l[i].getAttribute('data-qf-text'));if(v!==undefined)l[i].textContent=v===null?'':typeof v==='object'?JSON.stringify(v):String(v)}}
function setData(v){window.qf.data=v===undefined?null:v;bindData();try{window.dispatchEvent(new CustomEvent('qf:data',{detail:window.qf.data}))}catch(e){}soon()}
${FORM_HELPERS_JS}
${formsJs}
var manual=false,uses=false,locked=false,editing=!!INIT.editing,req=0,waits={},apiTick=0,banner=null;
function used(){if(!uses){uses=true;send({type:'uses-answers'})}}
function fields(){return d.querySelectorAll('input[name],select[name],textarea[name]')}
function showError(msg){if(!d.body)return;if(!banner){banner=d.createElement('div');banner.setAttribute('role','alert');banner.style.cssText='position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:8px 12px;border-radius:8px;font:13px var(--qf-font,system-ui);background:var(--qf-surface,#222);color:var(--qf-bad,#f87171);border:1px solid var(--qf-bad,#f87171);box-shadow:0 4px 16px rgba(0,0,0,.25);cursor:pointer';banner.title='Dismiss';banner.onclick=function(){banner.remove();banner=null};}
banner.textContent=msg;if(!banner.parentNode)d.body.appendChild(banner)}
function clearError(){if(banner){banner.remove();banner=null}}
function lockFields(on){locked=on;var f=d.querySelectorAll('input,select,textarea,button'),i,el;for(i=0;i<f.length;i++){el=f[i];if(el.closest&&el.closest('[data-qf-kit]'))continue;
if(on){if(!el.disabled){el.disabled=true;el.setAttribute('data-qf-locked','')}}else if(el.hasAttribute('data-qf-locked')){el.disabled=false;el.removeAttribute('data-qf-locked')}}
de.toggleAttribute('data-qf-locked',!!on);try{window.dispatchEvent(new Event('qf:lock'))}catch(e){}if(typeof qfReportSoon==='function')qfReportSoon()}
function valid(o){return (o&&o.validate===false)||typeof qfValidate!=='function'||qfValidate(d)}
function invalid(){var e=new Error('Some answers are missing or not valid.');return Promise.reject(e)}
function post(status,data){used();if(INIT.readOnly){showError(INIT.readOnly);return Promise.reject(new Error(INIT.readOnly))}
var json;try{json=JSON.stringify(data===undefined?null:data)}catch(e){showError('The answer can\\u2019t be saved: it is not JSON ('+e.message+').');return Promise.reject(e)}
if(json.length>MAXB){var err='The answer is too large to save (over '+Math.round(MAXB/1048576)+' MB).';showError(err);return Promise.reject(new Error(err))}
return new Promise(function(res,rej){var id=++req;waits[id]={res:res,rej:rej};send({type:'answer-save',req:id,status:status,data:JSON.parse(json)})})}
function setAnswer(a,ed){var qf=window.qf;qf.answer=a;editing=!!ed;
var final=a&&(a.status==='submitted'||a.status==='declined');
if(!manual){if(a&&a.data&&typeof a.data==='object')qfRestore(fields(),a.data);lockFields(final&&!editing)}
try{window.dispatchEvent(new CustomEvent('qf:answer',{detail:a}))}catch(e){}soon()}
window.qf={answer:INIT.answer,data:INIT.data===undefined?null:INIT.data,
save:function(data){manual=true;return post('draft',data)},
submit:function(data,o){apiTick=1;setTimeout(function(){apiTick=0},0);if(!valid(o))return invalid();return post('submitted',data)},
validate:function(el){return typeof qfValidate!=='function'||qfValidate(el||d)},
skip:function(){apiTick=1;setTimeout(function(){apiTick=0},0);return post('declined',null)},
get editing(){return editing},get locked(){return locked},get errors(){return errs.slice()}};
addEventListener('message',function(e){var m=e.data;if(e.source!==P||!m||m.__qfRender!==1)return;
if(m.type==='data'){setData(m.data)}
else if(m.type==='theme'){var s=d.getElementById('qf-theme');if(s)s.textContent=m.css;de.setAttribute('data-theme',m.mode==='light'?'light':'dark');soon()}
else if(m.type==='answer-ack'){var w=waits[m.req];if(!w)return;delete waits[m.req];if(m.ok){clearError();if(m.answer){if(m.answer.status!=='draft')setAnswer(m.answer,false);else window.qf.answer=m.answer}w.res(m.answer||null)}else{showError(m.error||'The answer could not be saved.');w.rej(new Error(m.error||'not saved'))}}
else if(m.type==='answer'){setAnswer(m.answer||null,m.editing)}
else if(m.type==='request-submit'){if(typeof qfRequestSubmit==='function')qfRequestSubmit()}
else if(m.type==='edit'){editing=true;if(!manual)lockFields(false);try{window.dispatchEvent(new CustomEvent('qf:edit',{detail:window.qf.answer}))}catch(e){}}});
addEventListener('keydown',function(e){if(e.key==='Escape'&&!e.defaultPrevented)send({type:'escape'})});
addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;
var h=a.getAttribute('href')||'';if(h.charAt(0)==='#')return;e.preventDefault();send({type:'link',href:a.href})},true);
function onField(e){var t=e.target;if(manual||locked||!t||!t.name||!t.closest)return;used();post('draft',qfCapture(fields())).catch(function(){})}
d.addEventListener('input',onField,true);d.addEventListener('change',onField,true);
addEventListener('submit',function(e){var pre=e.defaultPrevented;if(!pre)e.preventDefault();if(pre||apiTick||manual||locked)return;
var data=qfCapture(fields()),sb=e.submitter;if(sb&&sb.name)data[sb.name]=sb.value;post('submitted',data).catch(function(){})});
var sq=0;addEventListener('scroll',function(){if(sq)return;sq=1;requestAnimationFrame(function(){sq=0;send({type:'scroll',y:Math.round(window.scrollY||0)})})},{passive:true});
function start(){if(window.ResizeObserver){var r=new ResizeObserver(soon);r.observe(de);if(d.body)r.observe(d.body)}
if(window.MutationObserver)new MutationObserver(soon).observe(de,{subtree:true,childList:true,attributes:true,characterData:true});
addEventListener('load',function(){soon();if(INIT.scrollY>0)requestAnimationFrame(function(){window.scrollTo(0,INIT.scrollY)})});
addEventListener('resize',soon);if(d.fonts&&d.fonts.ready)d.fonts.ready.then(soon);
if(d.querySelector('meta[name="qf-answers"][content="manual"]'))manual=true;if(typeof qfFormsStart==='function')qfFormsStart();if(fields().length||d.querySelector('form'))used();if(INIT.answer)used();
setAnswer(INIT.answer,INIT.editing);if(window.qf.data!=null)setData(window.qf.data);soon()}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',start);else start();
})();`
}

/**
 * The full document to write into the frame: the injection goes right after `<head>` (or a new
 * `<head>` after `<html>`); a fragment is wrapped in a document. A missing doctype is added
 * (no quirks mode).
 */
export function buildPageHtml(html: string, mode: ThemeMode, tokens: ThemeTokens, maxHeight = 1600, init: PageInit = NO_INIT, assets: PageAssets = NO_ASSETS): string {
  const kit = usesKit(html) && !!assets.kitJs
  // The page's own `</style>` / `</script>` cannot appear in the assets (they are our files).
  const inject =
    `<meta charset="utf-8"><meta name="color-scheme" content="${mode}">` +
    `<style id="qf-theme">${themeCss(mode, tokens)}</style><style id="qf-base">${BASE_CSS}</style>` +
    (assets.formsCss ? `<style id="qf-forms">${assets.formsCss}</style>` : '') +
    (kit ? `<style id="qf-kit">${assets.kitCss}</style>` : '') +
    `<script>${bridgeScript(mode, maxHeight, init, assets.formsJs)}</script>` +
    (kit ? `<script>(function(){${assets.kitJs}
})();</script>` : '')
  const body = html.replace(/^﻿/, '')
  const doctype = /^\s*<!doctype/i.test(body) ? '' : '<!doctype html>\n'
  const head = /<head(?:\s[^>]*)?>/i.exec(body)
  if (head) return doctype + body.slice(0, head.index + head[0].length) + inject + body.slice(head.index + head[0].length)
  const root = /<html(?:\s[^>]*)?>/i.exec(body)
  if (root) return doctype + body.slice(0, root.index + root[0].length) + `<head>${inject}</head>` + body.slice(root.index + root[0].length)
  return `<!doctype html>\n<html data-theme="${mode}"><head>${inject}</head><body>\n${body}\n</body></html>`
}

/** The policy of the chat's frame (assets/render-frame.html; a test keeps the two the same). */
export const FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"

/**
 * The document `quadflow show snapshot` renders: what the chat writes into its frame, with the
 * frame's policy as the very first thing in `<head>` (the chat's frame has it before the page is
 * written into it).
 */
export function snapshotDocument(html: string, mode: ThemeMode, tokens: ThemeTokens, init: PageInit = NO_INIT, assets: PageAssets = NO_ASSETS, maxHeight = 1600): string {
  const doc = buildPageHtml(html, mode, tokens, maxHeight, init, assets)
  const csp = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`
  const head = /<head(?:\s[^>]*)?>/i.exec(doc)
  return head ? doc.slice(0, head.index + head[0].length) + csp + doc.slice(head.index + head[0].length) : csp + doc
}

/** The chat's theme as the snapshot command reads it (pluginData `theme.json`, written by the chat). */
export interface SavedTheme {
  mode: ThemeMode
  tokens: Partial<Record<ThemeMode, ThemeTokens>>
  updatedAt: string
}
export const THEME_FILE = 'theme.json'

export function parseSavedTheme(text: string | null | undefined): SavedTheme | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as SavedTheme
    if (!v || (v.mode !== 'dark' && v.mode !== 'light') || typeof v.tokens !== 'object' || !v.tokens) return null
    const ok = (t: unknown): t is ThemeTokens => !!t && typeof t === 'object' && ['bg', 'surface', 'text', 'muted', 'border', 'accent', 'font', 'mono'].every((k) => typeof (t as Record<string, unknown>)[k] === 'string')
    return { mode: v.mode, tokens: { ...(ok(v.tokens.dark) ? { dark: v.tokens.dark } : {}), ...(ok(v.tokens.light) ? { light: v.tokens.light } : {}) }, updatedAt: String(v.updatedAt ?? '') }
  } catch {
    return null
  }
}

export type PageMessage =
  | { type: 'ready' }
  | { type: 'height'; h: number }
  | { type: 'link'; href: string }
  | { type: 'uses-answers' }
  | { type: 'answer-save'; req: number; status: 'draft' | 'submitted' | 'declined'; data: unknown }
  | { type: 'scroll'; y: number }
  | { type: 'submit-state'; can: boolean; top: number | null; bottom: number | null; label: string }
  | { type: 'reveal'; top: number; bottom: number }
  | { type: 'steps'; steps: number[] }
  | { type: 'pip'; r: PipRect | null }
  | { type: 'escape' }

/** A page region in document px (the `data-qf-pip` element). */
export interface PipRect {
  top: number
  left: number
  width: number
  height: number
}

/** A message from the page / frame, or null when it is not one of ours. */
export function readMessage(data: unknown): PageMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const m = data as Record<string, unknown>
  if (m.__qfRender !== 1) return null
  if (m.type === 'ready') return { type: 'ready' }
  if (m.type === 'height' && typeof m.h === 'number' && Number.isFinite(m.h)) return { type: 'height', h: Math.max(0, m.h) }
  if (m.type === 'link' && typeof m.href === 'string') return { type: 'link', href: m.href }
  if (m.type === 'uses-answers') return { type: 'uses-answers' }
  if (m.type === 'scroll' && typeof m.y === 'number' && Number.isFinite(m.y)) return { type: 'scroll', y: Math.max(0, m.y) }
  if (m.type === 'submit-state' && typeof m.can === 'boolean') {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    return { type: 'submit-state', can: m.can, top: n(m.top), bottom: n(m.bottom), label: typeof m.label === 'string' ? m.label.slice(0, 40) : 'Submit' }
  }
  if (m.type === 'reveal' && typeof m.top === 'number' && typeof m.bottom === 'number' && Number.isFinite(m.top) && Number.isFinite(m.bottom))
    return { type: 'reveal', top: m.top, bottom: m.bottom }
  if (m.type === 'escape') return { type: 'escape' }
  if (m.type === 'pip') {
    const r = m.r
    if (Array.isArray(r) && r.length === 4 && r.every((x) => typeof x === 'number' && Number.isFinite(x)) && r[2] > 0 && r[3] > 0)
      return { type: 'pip', r: { top: Math.max(0, r[0]), left: Math.max(0, r[1]), width: r[2], height: r[3] } }
    return { type: 'pip', r: null }
  }
  if (m.type === 'steps' && Array.isArray(m.steps)) return { type: 'steps', steps: m.steps.map((x) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0)).slice(0, 20) }
  if (m.type === 'answer-save' && typeof m.req === 'number' && (m.status === 'draft' || m.status === 'submitted' || m.status === 'declined'))
    return { type: 'answer-save', req: m.req, status: m.status, data: m.data ?? null }
  return null
}
