import type { PluginContext, PluginSkillSourceStatus } from '@quadflow/plugin-api'
import { SNITCH_LICENSE_URL, SNITCH_URL, shortSha } from './model'
import { SnitchLogo } from './SnitchLogo'

export function openUrl(ctx: PluginContext, url: string) {
  void ctx.shell.openExternal(url).catch((e) => ctx.log.warn('openExternal failed:', e))
}

function Link({ ctx, url, children }: { ctx: PluginContext; url: string; children: string }) {
  return (
    <a
      href={url}
      className="qf-snitch__link"
      onClick={(e) => {
        e.preventDefault()
        openUrl(ctx, url)
      }}
    >
      {children}
    </a>
  )
}

/** Who made the skills, their license and where they come from. */
export function Credit({ ctx, source }: { ctx: PluginContext; source: PluginSkillSourceStatus | null }) {
  const repo = source?.repo ?? 'naieum/snitchmarketplace'
  return (
    <p className="qf-snitch__credit" data-testid="snitch-credit">
      <SnitchLogo size={12} className="qf-snitch__credit-logo" />
      Snitch skills are made by <Link ctx={ctx} url={SNITCH_URL}>Snitch</Link> and licensed{' '}
      <Link ctx={ctx} url={SNITCH_LICENSE_URL}>MIT with Commons Clause</Link>. QuadFlow downloads them from{' '}
      <Link ctx={ctx} url={`https://github.com/${repo}`}>{repo}</Link>
      {source ? ` at commit ${shortSha(source.ref)}` : ''}; they are not part of QuadFlow.
    </p>
  )
}
