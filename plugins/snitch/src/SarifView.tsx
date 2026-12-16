/** A SARIF export as a findings list grouped by severity; a finding opens its file at the line. */
import { useMemo } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Badge } from '@quadflow/ui'
import { openInEditor } from './actions'
import { groupBySeverity, locationText, parseSarif, type SarifLevel } from './sarif'
import { Empty, Section } from './Section'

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
  if (!parsed.report) return <Empty icon="file">Not a readable SARIF file: {parsed.error}.</Empty>
  const { report } = parsed
  if (report.findings.length === 0) return <Empty icon="file">No findings in this SARIF file.</Empty>
  return (
    <div className="qf-snitch__sarif" data-testid="snitch-sarif">
      {report.tools.length > 0 && <div className="qf-snitch__muted qf-snitch__wrap">From {report.tools.join(', ')}</div>}
      {groupBySeverity(report.findings).map((g) => (
        <Section
          key={g.level}
          title={TITLES[g.level]}
          collapsible
          defaultOpen={g.level !== 'note'}
          meta={<Badge tone={TONES[g.level]}>{g.findings.length}</Badge>}
        >
          <ul className="qf-snitch__findings">
            {g.findings.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`qf-snitch__finding qf-snitch__finding--${g.level}`}
                  disabled={!f.path}
                  title={f.path ? `Open ${locationText(f)}` : undefined}
                  onClick={() => f.path && void openInEditor(ctx, f.path, f.line)}
                >
                  <span className="qf-snitch__finding-head">
                    {f.ruleId && <code className="qf-snitch__finding-rule">{f.ruleId}</code>}
                    <span className="qf-snitch__finding-loc qf-snitch__mono">{locationText(f)}</span>
                  </span>
                  <span className="qf-snitch__finding-msg">{f.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </div>
  )
}
