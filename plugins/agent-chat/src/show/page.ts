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
 */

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
export const SERIES: Record<ThemeMode, string[]> = {
  dark: ['#6ea8fe', '#f5a524', '#3ecf8e', '#f472b6', '#a78bfa', '#22d3ee', '#fb7185', '#a3e635'],
  light: ['#2563eb', '#d97706', '#059669', '#db2777', '#7c3aed', '#0891b2', '#e11d48', '#65a30d'],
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
  ':where(body){margin:0;padding:16px}' +
  ':where(code,pre,kbd,samp){font-family:var(--qf-mono)}' +
  ':where(a){color:var(--qf-accent)}' +
  ':where(table){border-collapse:collapse}' +
  ':where(th,td){border-bottom:1px solid var(--qf-border);padding:6px 10px;text-align:left}' +
  ':where(th){color:var(--qf-muted);font-weight:600}'

/** The injected script (runs first in the page's `<head>`). `MAX` caps the reported height. */
export function bridgeScript(mode: ThemeMode, maxHeight: number): string {
  return `(function(){
var d=document,de=d.documentElement,P=parent,last=-1,q=0;
de.setAttribute('data-theme',${JSON.stringify(mode)});
function send(m){m.__qfRender=1;try{P.postMessage(m,'*')}catch(e){}}
function measure(){q=0;var b=d.body,h=Math.ceil(Math.max(de.getBoundingClientRect().height,b?b.scrollHeight:0));
if(h>${maxHeight})h=${maxHeight};if(h!==last){last=h;send({type:'height',h:h})}}
function soon(){if(!q){q=1;requestAnimationFrame(measure)}}
addEventListener('message',function(e){var m=e.data;if(e.source!==P||!m||m.__qfRender!==1||m.type!=='theme')return;
var s=d.getElementById('qf-theme');if(s)s.textContent=m.css;de.setAttribute('data-theme',m.mode==='light'?'light':'dark');soon()});
addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;
var h=a.getAttribute('href')||'';if(h.charAt(0)==='#')return;e.preventDefault();send({type:'link',href:a.href})},true);
addEventListener('submit',function(e){if(!e.defaultPrevented)e.preventDefault()});
function start(){if(window.ResizeObserver){var r=new ResizeObserver(soon);r.observe(de);if(d.body)r.observe(d.body)}
if(window.MutationObserver)new MutationObserver(soon).observe(de,{subtree:true,childList:true,attributes:true,characterData:true});
addEventListener('load',soon);addEventListener('resize',soon);if(d.fonts&&d.fonts.ready)d.fonts.ready.then(soon);soon()}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',start);else start();
})();`
}

/**
 * The full document to write into the frame: the injection goes right after `<head>` (or a new
 * `<head>` after `<html>`); a fragment is wrapped in a document. A missing doctype is added
 * (no quirks mode).
 */
export function buildPageHtml(html: string, mode: ThemeMode, tokens: ThemeTokens, maxHeight = 1600): string {
  const inject =
    `<meta charset="utf-8"><meta name="color-scheme" content="${mode}">` +
    `<style id="qf-theme">${themeCss(mode, tokens)}</style><style id="qf-base">${BASE_CSS}</style>` +
    `<script>${bridgeScript(mode, maxHeight)}</script>`
  const body = html.replace(/^﻿/, '')
  const doctype = /^\s*<!doctype/i.test(body) ? '' : '<!doctype html>\n'
  const head = /<head(?:\s[^>]*)?>/i.exec(body)
  if (head) return doctype + body.slice(0, head.index + head[0].length) + inject + body.slice(head.index + head[0].length)
  const root = /<html(?:\s[^>]*)?>/i.exec(body)
  if (root) return doctype + body.slice(0, root.index + root[0].length) + `<head>${inject}</head>` + body.slice(root.index + root[0].length)
  return `<!doctype html>\n<html data-theme="${mode}"><head>${inject}</head><body>\n${body}\n</body></html>`
}

/** A message from the page / frame, or null when it is not one of ours. */
export function readMessage(data: unknown): { type: 'ready' } | { type: 'height'; h: number } | { type: 'link'; href: string } | null {
  if (typeof data !== 'object' || data === null) return null
  const m = data as Record<string, unknown>
  if (m.__qfRender !== 1) return null
  if (m.type === 'ready') return { type: 'ready' }
  if (m.type === 'height' && typeof m.h === 'number' && Number.isFinite(m.h)) return { type: 'height', h: Math.max(0, m.h) }
  if (m.type === 'link' && typeof m.href === 'string') return { type: 'link', href: m.href }
  return null
}
