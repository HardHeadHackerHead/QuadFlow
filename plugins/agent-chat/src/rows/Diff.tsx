import type { DiffHunk } from '../parse'

export function Diff({ hunks }: { hunks: DiffHunk[] }) {
  return (
    <div className="qf-ac__diff">
      {hunks.map((h, i) => (
        <div key={i} className="qf-ac__hunk">
          {h.oldStart > 0 && <div className="qf-ac__hunkhead">@@ -{h.oldStart} +{h.newStart} @@</div>}
          {h.lines.map((l, j) => (
            <div key={j} className={`qf-ac__dl qf-ac__dl--${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx'}`}>
              {l || ' '}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
