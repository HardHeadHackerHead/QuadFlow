/**
 * Recent agent sessions of the current project, for the session browser (the Agent Chat tile
 * opened on its own). Reads only the directory listings plus a few KB of each file, through the
 * `home` scope (`fs:read:home`).
 *
 * Where sessions live comes from `agents.sessionRoots()` (absolute roots); the plugin API has no
 * home-folder call, so `findHome` derives it by probing which tail of a root exists in `home`.
 *  - Claude Code: `<root>/<project dir, non-alphanumerics as "-">/*.jsonl`, file name = session id;
 *  - Codex: `<root>/YYYY/MM/DD/rollout-*.jsonl`, kept when the `session_meta` cwd is in the project.
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { homeSuffixes, relativeTo, stripSuffix } from '../paths/detect'
import { chatProvider } from '../providers'
import { claudeFirstPrompt, claudeTitle, codexCwd, codexFirstPrompt, codexSessionId, nonalnumDash, numericDesc } from './parse'

export interface BrowserSession {
  providerId: string
  sessionId: string
  /** The transcript, relative to the home folder. */
  homePath: string
  /** The directory the agent ran in (resume there). */
  cwd: string
  modifiedAt: number
  size: number
  /** `undefined` until read; `null` when the file has none. */
  title?: string | null
}

/** Sessions listed per provider. */
const MAX_PER_PROVIDER = 40
/** Codex: day folders and files looked at (newest first) to find this project's sessions. */
const CODEX_MAX_DAYS = 60
const CODEX_MAX_FILES = 400
const HEAD_BYTES = 64 * 1024
const TAIL_BYTES = 64 * 1024

type Root = { providerId: string; root: string; glob: string; cwdSegments: number }

/** The home folder: the longest tail of a session root that exists below `home`. */
export async function findHome(ctx: PluginContext, roots: Root[]): Promise<{ home: string; rels: Map<string, string> } | null> {
  const rels = new Map<string, string>()
  let home: string | null = null
  for (const r of roots) {
    for (const suffix of homeSuffixes(r.root)) {
      const st = await ctx.fs.stat(suffix, 'home').catch(() => null)
      if (st?.kind === 'dir') {
        const h = stripSuffix(r.root, suffix)
        if (h) {
          home ??= h
          rels.set(r.providerId, suffix)
        }
        break
      }
    }
  }
  return home ? { home, rels } : null
}

async function claudeSessions(ctx: PluginContext, rel: string, projectRoot: string): Promise<BrowserSession[]> {
  const dir = `${rel}/${nonalnumDash(projectRoot)}`
  const entries = await ctx.fs.list(dir, 'home').catch(() => [])
  return entries
    .filter((e) => e.kind === 'file' && e.name.endsWith('.jsonl'))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, MAX_PER_PROVIDER)
    .map((e) => ({ providerId: 'claude-code', sessionId: e.name.replace(/\.jsonl$/, ''), homePath: `${dir}/${e.name}`, cwd: projectRoot, modifiedAt: e.modifiedAt, size: e.size }))
}

async function list(ctx: PluginContext, path: string) {
  return ctx.fs.list(path, 'home').catch(() => [])
}

async function codexSessions(ctx: PluginContext, rel: string, projectRoot: string): Promise<BrowserSession[]> {
  const files: { path: string; name: string; modifiedAt: number; size: number }[] = []
  let days = 0
  outer: for (const y of numericDesc((await list(ctx, rel)).filter((e) => e.kind === 'dir').map((e) => e.name))) {
    for (const m of numericDesc((await list(ctx, `${rel}/${y}`)).filter((e) => e.kind === 'dir').map((e) => e.name))) {
      for (const d of numericDesc((await list(ctx, `${rel}/${y}/${m}`)).filter((e) => e.kind === 'dir').map((e) => e.name))) {
        for (const e of await list(ctx, `${rel}/${y}/${m}/${d}`)) {
          if (e.kind === 'file' && /^rollout-.*\.jsonl$/.test(e.name)) files.push({ path: `${rel}/${y}/${m}/${d}/${e.name}`, name: e.name, modifiedAt: e.modifiedAt, size: e.size })
        }
        if (++days >= CODEX_MAX_DAYS || files.length >= CODEX_MAX_FILES) break outer
      }
    }
  }
  files.sort((a, b) => b.modifiedAt - a.modifiedAt)
  const out: BrowserSession[] = []
  // In small batches, newest first, until enough sessions of this project are found.
  for (let i = 0; i < files.length && out.length < MAX_PER_PROVIDER; i += 8) {
    const batch = await Promise.all(
      files.slice(i, i + 8).map(async (f) => {
        const head = await ctx.fs.readRange(f.path, 'home', { offset: 0, maxBytes: 16 * 1024 }).then((r) => r.text, () => '')
        const cwd = codexCwd(head)
        if (!cwd || relativeTo(cwd, projectRoot) === null) return null
        const id = codexSessionId(f.name, head)
        return id ? { providerId: 'codex', sessionId: id, homePath: f.path, cwd, modifiedAt: f.modifiedAt, size: f.size } : null
      }),
    )
    for (const s of batch) if (s && out.length < MAX_PER_PROVIDER) out.push(s)
  }
  return out
}

export interface SessionList {
  home: string | null
  sessions: BrowserSession[]
}

/** Recent sessions of `projectRoot` of every supported provider, newest first. */
export async function listSessions(ctx: PluginContext, projectRoot: string): Promise<SessionList> {
  const roots = (await ctx.agents.sessionRoots()).filter((r) => chatProvider(r.providerId))
  const found = await findHome(ctx, roots)
  if (!found) return { home: null, sessions: [] }
  const all: BrowserSession[] = []
  for (const r of roots) {
    const rel = found.rels.get(r.providerId)
    if (!rel) continue
    // Providers are told apart by layout: the project in the path (Claude) or in the file (Codex).
    const got = r.cwdSegments > 0 ? await claudeSessions(ctx, rel, projectRoot) : await codexSessions(ctx, rel, projectRoot)
    for (const s of got) all.push({ ...s, providerId: r.providerId })
  }
  all.sort((a, b) => b.modifiedAt - a.modifiedAt)
  return { home: found.home, sessions: all }
}

/** Read a session's title (Claude: its `ai-title`; else the first prompt). */
export async function readTitle(ctx: PluginContext, s: BrowserSession): Promise<string | null> {
  const codex = s.homePath.includes('/rollout-')
  if (!codex) {
    const tail = await ctx.fs.tail(s.homePath, 'home', { maxBytes: TAIL_BYTES }).then((r) => r.text, () => '')
    const t = claudeTitle(tail)
    if (t) return t
  }
  const head = await ctx.fs.readRange(s.homePath, 'home', { offset: 0, maxBytes: HEAD_BYTES }).then((r) => r.text, () => '')
  return codex ? codexFirstPrompt(head) : claudeFirstPrompt(head)
}
