/**
 * What a Snitch update brings, before the user clicks Update: Snitch's commits between our pin and
 * the newer commit and the skill folders they changed (GitHub compare API).
 */
import { useEffect, useState } from 'react'
import type { PluginContext, PluginSkillSourceStatus } from '@quadflow/plugin-api'
import { Spinner } from '@quadflow/ui'
import { errorText, fetchChangelog } from './actions'
import { openUrl } from './Credit'
import { compareUrl, shortSha, skillLabel, type Changelog as Log } from './model'

const SHOWN = 12

export function Changelog({ ctx, source, to }: { ctx: PluginContext; source: PluginSkillSourceStatus; to: string }) {
  const [log, setLog] = useState<Log | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setLog(null)
    setError(null)
    fetchChangelog(ctx, source, to)
      .then((l) => live && setLog(l))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [ctx, source.ref, source.repo, to]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="qf-snitch__muted qf-snitch__wrap">Could not load the changes ({error}).</p>
  if (!log)
    return (
      <div className="qf-snitch__loading">
        <Spinner size="sm" /> <span className="qf-snitch__muted">Loading the changes…</span>
      </div>
    )
  const known = log.skills.filter((s) => !s.startsWith('skills/'))
  const unknown = log.skills.filter((s) => s.startsWith('skills/'))
  return (
    <div className="qf-snitch__changelog" data-testid="snitch-changelog">
      <div className="qf-snitch__muted qf-snitch__wrap">
        {log.total} commit{log.total === 1 ? '' : 's'} since {shortSha(log.from)}
        {log.skills.length ? ` · changed skills: ${known.map(skillLabel).join(', ')}` : ' · no skill folder changed'}
        {unknown.length ? `${known.length ? ', ' : ''}new or unknown: ${unknown.map((u) => u.slice(7)).join(', ')}` : ''}
        {log.otherFiles ? ` · ${log.otherFiles} other file${log.otherFiles === 1 ? '' : 's'}` : ''}
      </div>
      <ul className="qf-snitch__commits">
        {log.commits.slice(0, SHOWN).map((c) => (
          <li key={c.sha}>
            <code>{shortSha(c.sha)}</code>
            <span className="qf-snitch__commit-msg">{c.message ?? ''}</span>
            {c.date && <span className="qf-snitch__commit-date">{new Date(c.date).toLocaleDateString()}</span>}
          </li>
        ))}
        {log.commits.length > SHOWN && (
          <li>
            <a
              href={compareUrl(source.repo, log.from, log.to)}
              className="qf-snitch__link"
              onClick={(e) => {
                e.preventDefault()
                openUrl(ctx, compareUrl(source.repo, log.from, log.to))
              }}
            >
              {log.total - SHOWN} more on GitHub
            </a>
          </li>
        )}
      </ul>
    </div>
  )
}
