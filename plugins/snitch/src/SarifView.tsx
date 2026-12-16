/**
 * A SARIF export as a full findings screen: counts by severity (click to filter), a text filter,
 * the findings grouped by severity or by file, each with its rule, message, location (opens the
 * file at the line) and the rule's help when the SARIF has it. Notes start collapsed.
 */
import { useMemo, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Badge, Icon, SearchInput } from '@quadflow/ui'
import { openInEditor } from './actions'
import { openUrl } from './Credit'
import { splitPath } from './model'
import { SARIF_LEVELS, countByLevel, groupByFile, groupBySeverity, locationText, matchesQuery, parseSarif, type SarifFinding, type SarifLevel } from './sarif'
import { Empty, Section } from './Section'

const TITLES: Record<SarifLevel, string> = { error: 'Errors', warning: 'Warnings', note: 'Notes' }
const ONE: Record<SarifLevel, string> = { error: 'Error', warning: 'Warning', note: 'Note' }
const TONES = { error: 'error', warning: 'warning', note: 'neutral' } as const
type GroupBy = 'severity' | 'file'

export function SarifView({ ctx, text, projectRoot }: { ctx: PluginContext; text: string; projectRoot: string }) {
  const parsed = useMemo(() => {
    try {
      return { report: parseSarif(text, projectRoot), error: null }
    } catch (e) {
      return { report: null, error: e instanceof Error ? e.message : String(e) }
    }
  }, [text, projectRoot])
  const [levels, setLevels] = useState<SarifLevel[]>([])
  const [query, setQuery] = useState('')
  const [groupBy, setGroupBy] = useState<GroupBy>('severity')

  const all = parsed.report?.findings ?? []
  const counts = useMemo(() => countByLevel(all), [all])
  const shown = useMemo(() => all.filter((f) => (levels.length === 0 || levels.includes(f.level)) && matchesQuery(f, query)), [all, levels, query])

  if (!parsed.report)
    return (
      <div className="qf-snitch__screen-pad">
        <Empty icon="file">Not a readable SARIF file: {parsed.error}.</Empty>
      </div>
    )
  const { report } = parsed

  const toggle = (l: SarifLevel) => setLevels((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]))
  const filtering = levels.length > 0 || query.trim() !== ''
  const filterKey = `${groupBy}:${levels.join(',')}:${query.trim() ? 'q' : ''}`

  return (
    <div className="qf-snitch__screen-scroll">
      <div className="qf-snitch__sarif" data-testid="snitch-sarif">
        <div className="qf-snitch__sev-cards" role="group" aria-label="Filter by severity">
          {SARIF_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              className={`qf-snitch__sev qf-snitch__sev--${l}${levels.includes(l) ? ' qf-snitch__sev--on' : ''}`}
              aria-pressed={levels.includes(l)}
              disabled={counts[l] === 0}
              onClick={() => toggle(l)}
              title={levels.includes(l) ? `Show all severities` : `Show only ${TITLES[l].toLowerCase()}`}
              data-level={l}
            >
              <span className="qf-snitch__sev-count">{counts[l]}</span>
              <span className="qf-snitch__sev-label">{TITLES[l]}</span>
            </button>
          ))}
        </div>

        <div className="qf-snitch__sarif-bar">
          <div className="qf-snitch__sarif-search">
            <SearchInput size="sm" value={query} onChange={setQuery} placeholder="Filter by rule, message or file…" aria-label="Filter findings" />
          </div>
          <div className="qf-snitch__seg" role="group" aria-label="Group by">
            {(['severity', 'file'] as GroupBy[]).map((g) => (
              <button key={g} type="button" className={`qf-snitch__seg-btn${groupBy === g ? ' qf-snitch__seg-btn--on' : ''}`} aria-pressed={groupBy === g} onClick={() => setGroupBy(g)}>
                By {g}
              </button>
            ))}
          </div>
        </div>

        <div className="qf-snitch__sarif-sub">
          <span>
            {filtering ? `${shown.length} of ${all.length}` : all.length} finding{all.length === 1 ? '' : 's'}
            {report.tools.length > 0 && <> · from {report.tools.join(', ')}</>}
          </span>
          {filtering && (
            <button
              type="button"
              className="qf-snitch__textbtn"
              onClick={() => {
                setLevels([])
                setQuery('')
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {all.length === 0 ? (
          <Empty icon="file">No findings in this SARIF file.</Empty>
        ) : shown.length === 0 ? (
          <Empty icon="info">No findings match the filter.</Empty>
        ) : groupBy === 'severity' ? (
          groupBySeverity(shown).map((g) => (
            <Section
              key={`${filterKey}:${g.level}`}
              title={TITLES[g.level]}
              collapsible
              defaultOpen={g.level !== 'note' || filtering}
              meta={<Badge tone={TONES[g.level]}>{g.findings.length}</Badge>}
            >
              <FindingList ctx={ctx} findings={g.findings} />
            </Section>
          ))
        ) : (
          groupByFile(shown).map((g) => (
            <Section
              key={`${filterKey}:${g.path ?? ''}`}
              title={g.path ?? '(no location)'}
              titleTitle={g.path ?? undefined}
              plain
              collapsible
              meta={<Badge tone="neutral">{g.findings.length}</Badge>}
            >
              <FindingList ctx={ctx} findings={g.findings} byFile />
            </Section>
          ))
        )}
      </div>
    </div>
  )
}

function FindingList({ ctx, findings, byFile }: { ctx: PluginContext; findings: SarifFinding[]; byFile?: boolean }) {
  return (
    <ul className="qf-snitch__findings">
      {findings.map((f, i) => (
        <li key={i} className={`qf-snitch__finding qf-snitch__finding--${f.level}`} data-level={f.level}>
          <div className="qf-snitch__finding-head">
            {byFile && <span className={`qf-snitch__finding-sev qf-snitch__finding-sev--${f.level}`}>{ONE[f.level]}</span>}
            {f.ruleId && <code className="qf-snitch__finding-rule">{f.ruleId}</code>}
            {f.ruleName && f.ruleName !== f.ruleId && <span className="qf-snitch__finding-name">{f.ruleName}</span>}
          </div>
          <div className="qf-snitch__finding-msg">{f.message}</div>
          <div className="qf-snitch__finding-foot">
            {f.path ? (
              <button
                type="button"
                className="qf-snitch__finding-loc qf-snitch__mono"
                title={`Open ${locationText(f)}`}
                onClick={() => void openInEditor(ctx, f.path!, f.line)}
              >
                <Icon name="file" />
                <span>{byFile ? (f.line ? `Line ${f.line}${f.column ? `, column ${f.column}` : ''}` : splitPath(f.path).name) : locationText(f)}</span>
              </button>
            ) : (
              <span className="qf-snitch__finding-noloc">No location</span>
            )}
          </div>
          {(f.help || f.helpUri) && (
            <details className="qf-snitch__finding-help">
              <summary>Rule help</summary>
              {f.help && <div className="qf-snitch__finding-help-text">{f.help}</div>}
              {f.helpUri && (
                <a
                  href={f.helpUri}
                  className="qf-snitch__link"
                  onClick={(e) => {
                    e.preventDefault()
                    openUrl(ctx, f.helpUri!)
                  }}
                >
                  {f.helpUri}
                </a>
              )}
            </details>
          )}
        </li>
      ))}
    </ul>
  )
}
