/**
 * Skills and custom commands on disk for the `/` menu (cached a minute per project):
 *
 * - Claude Code: `.claude/skills/<name>/SKILL.md` and `.claude/commands/**\/*.md` in the project
 *   (`fs:read:project`) and in the home folder (`fs:read:home`). A command in a subfolder keeps its
 *   file name (`frontend/test.md` → `/test`), as Claude Code shows it.
 * - Codex: custom prompts `~/.codex/prompts/<name>.md` → `/prompts:<name>`.
 *
 * Read failures (folder missing, permission) just leave entries out.
 */
import type { FsScope, PluginContext } from '@quadflow/plugin-api'
import { builtinsFor, commandFromFile, type CommandSource, type SlashCommand } from './slash'

const TTL_MS = 60_000
const MAX_FILES = 300
const cache = new Map<string, { at: number; list: Promise<SlashCommand[]> }>()

async function list(ctx: PluginContext, path: string, scope: FsScope) {
  try {
    return await ctx.fs.list(path, scope)
  } catch {
    return []
  }
}

async function read(ctx: PluginContext, path: string, scope: FsScope): Promise<string | null> {
  try {
    return await ctx.fs.readText(path, scope)
  } catch {
    return null
  }
}

async function skills(ctx: PluginContext, base: string, scope: FsScope, source: CommandSource): Promise<SlashCommand[]> {
  const out: SlashCommand[] = []
  for (const e of (await list(ctx, `${base}/skills`, scope)).slice(0, MAX_FILES)) {
    if (e.kind !== 'dir') continue
    const md = await read(ctx, `${base}/skills/${e.name}/SKILL.md`, scope)
    if (md !== null) out.push(commandFromFile(e.name, md, { source, skill: true }))
  }
  return out
}

async function commands(ctx: PluginContext, dir: string, scope: FsScope, source: CommandSource, prefix = '', depth = 0, budget = { n: MAX_FILES }): Promise<SlashCommand[]> {
  const out: SlashCommand[] = []
  for (const e of await list(ctx, dir, scope)) {
    if (budget.n-- <= 0) break
    if (e.kind === 'dir' && depth < 3) out.push(...(await commands(ctx, `${dir}/${e.name}`, scope, source, prefix, depth + 1, budget)))
    else if (e.kind === 'file' && e.name.toLowerCase().endsWith('.md')) {
      const md = await read(ctx, `${dir}/${e.name}`, scope)
      if (md !== null) out.push(commandFromFile(e.name.slice(0, -3), md, { source, skill: false, prefix }))
    }
  }
  return out
}

async function discover(ctx: PluginContext, providerId: string): Promise<SlashCommand[]> {
  const hasProject = !!ctx.project.current()
  if (providerId === 'claude-code') {
    const [ps, pc, hs, hc] = await Promise.all([
      hasProject ? skills(ctx, '.claude', 'project', 'project') : [],
      hasProject ? commands(ctx, '.claude/commands', 'project', 'project') : [],
      skills(ctx, '.claude', 'home', 'personal'),
      commands(ctx, '.claude/commands', 'home', 'personal'),
    ])
    return [...ps, ...pc, ...hs, ...hc].sort((a, b) => a.name.localeCompare(b.name))
  }
  if (providerId === 'codex') return commands(ctx, '.codex/prompts', 'home', 'personal', 'prompts:')
  return []
}

/** Everything the `/` menu offers for `providerId`: discovered entries first, then the built-ins. */
export function slashCommands(ctx: PluginContext, providerId: string): Promise<SlashCommand[]> {
  const key = `${providerId}\u0000${ctx.project.current()?.root ?? ''}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.list
  const listP = discover(ctx, providerId)
    .catch(() => [] as SlashCommand[])
    .then((found) => [...builtinsFor(providerId), ...found])
  cache.set(key, { at: Date.now(), list: listP })
  return listP
}
