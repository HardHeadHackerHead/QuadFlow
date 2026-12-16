/** A SARIF export as a findings list grouped by severity; a finding opens its file at the line. */
import { useMemo } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Badge } from '@quadflow/ui'
import { openInEditor } from './actions'
import { groupBySeverity, locationText, parseSarif, type SarifLevel } from './sarif'

const TITLES: Record<SarifLevel, string> = { error: 'Errors', warning: 'Warnings', note: 'Notes' }
const TONES = { error: 'error', warning: 'warning', note: 'neutral' } as const

export function SarifView({ ctx, text, projectRoot }: { ctx: PluginContext; text: string; projectRoot: string }) {
  const parsed = useMemo(() => {
    try {
      return { report: parseSarif(text, projectRoot), error: null }
    } catch (e) {
      return { report: null, error: e instanceof Error ? e.message : String(e) }
    }
  }, [text, projectRoot])
  if (!parsed.report) return <p className="qf-snitch__muted">Not a readable SARIF file: {parsed.error}.</p>
  const { report } = parsed
  if (report.findings.length === 0) return <p className="qf-snitch__muted">No findings in this SARIF file.</p>
  return (
    <div className="qf-snitch__sarif" data-testid="snitch-sarif">
      {report.tools.length > 0 && <div className="qf-snitch__muted">From {report.tools.join(', ')}</div>}
      {groupBySeverity(report.findings).map((g) => (
        <section key={g.level}>
          <h4 className="qf-snitch__h">
            {TITLES[g.level]} <Badge tone={TONES[g.level]}>{g.findings.length}</Badge>
          </h4>
          <ul className="qf-snitch__findings">
            {g.findings.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="qf-snitch__finding"
                  disabled={!f.path}
                  title={f.path ? `Open ${locationText(f)}` : undefined}
                  onClick={() => f.path && void openInEditor(ctx, f.path, f.line)}
                >
                  <span className="qf-snitch__finding-head">
                    {f.ruleId && <code>{f.ruleId}</code>}
                    <span className="qf-snitch__path">{locationText(f)}</span>
                  </span>
                  <span className="qf-snitch__finding-msg">{f.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
