/**
 * Syntax highlighting: highlight.js core with a fixed set of languages (bundled, synchronous, no
 * wasm or network — works in a sandboxed frame too). Output is highlight.js HTML (`hljs-*`
 * classes, text already escaped); `rows.css` colors the classes with the host's `--qf-term-*`
 * palette, so the colors follow the light/dark theme. Pure (no DOM): unit-tested.
 */
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const LANGS = { bash, c, csharp, css, diff, dockerfile, go, ini, java, javascript, json, markdown, powershell, python, rust, sql, typescript, xml, yaml }
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def)

/** Text larger than this is shown plain (highlighting is synchronous). */
export const MAX_HIGHLIGHT = 200_000

/** Fence / tool language names that highlight.js does not know under that name. */
const ALIASES: Record<string, string> = {
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  shellsession: 'bash',
  ps: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  jsonc: 'json',
  json5: 'json',
  jsonl: 'json',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  vue: 'xml',
  md: 'markdown',
  mdx: 'markdown',
  yml: 'yaml',
  toml: 'ini',
  cfg: 'ini',
  conf: 'ini',
  rs: 'rust',
  py: 'python',
  h: 'c',
  hpp: 'c',
  cpp: 'c',
  cc: 'c',
  cxx: 'c',
  cs: 'csharp',
  patch: 'diff',
  docker: 'dockerfile',
  scss: 'css',
  less: 'css',
  kt: 'java',
}

/** The registered language for a fence / tool language name, or null. */
export function resolveLanguage(lang: string | null | undefined): string | null {
  if (!lang) return null
  const l = lang.toLowerCase()
  const name = ALIASES[l] ?? l
  return hljs.getLanguage(name) ? name : null
}

/** Language from a file path's name / extension (`src/a.tsx` → typescript). */
export function languageFromPath(path: string | null | undefined): string | null {
  if (!path) return null
  const base = path.replace(/\\/g, '/').split('/').pop()!.toLowerCase()
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile'
  if (base === 'cargo.lock') return 'ini'
  const dot = base.lastIndexOf('.')
  return dot > 0 ? resolveLanguage(base.slice(dot + 1)) : null
}

/** Escape text for HTML. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Highlighted HTML for `code`, or null when the language is unknown or the text too large. */
export function highlight(code: string, lang: string | null | undefined): string | null {
  const name = resolveLanguage(lang)
  if (!name || code.length > MAX_HIGHLIGHT) return null
  try {
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value
  } catch {
    return null
  }
}

/**
 * Split highlight.js HTML into one HTML string per source line. Spans that cross a line break are
 * closed at the end of the line and reopened on the next, so every line is well-formed.
 */
export function splitHtmlLines(html: string): string[] {
  const out: string[] = []
  const open: string[] = []
  let cur = ''
  const re = /<span[^>]*>|<\/span>|\n|[^<\n]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const t = m[0]
    if (t === '\n') {
      out.push(cur + '</span>'.repeat(open.length))
      cur = open.join('')
    } else if (t === '</span>') {
      open.pop()
      cur += t
    } else {
      if (t.startsWith('<span')) open.push(t)
      cur += t
    }
  }
  out.push(cur + '</span>'.repeat(open.length))
  return out
}

/** One HTML string per line of `code`: highlighted when possible, escaped otherwise. */
export function highlightLines(code: string, lang: string | null | undefined): string[] {
  const html = highlight(code, lang)
  return html === null ? code.split('\n').map(escapeHtml) : splitHtmlLines(html)
}
