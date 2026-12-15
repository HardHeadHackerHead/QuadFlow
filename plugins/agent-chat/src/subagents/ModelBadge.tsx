/**
 * The model a subagent runs on: a small pill with a dot colored by model family (Opus, Sonnet,
 * Haiku, Fable), "Sonnet 5.5"; the full id on hover. Quiet (no color) when it is the session's own
 * model, so agents on another model stand out. `dot` shows only the dot (tight spaces).
 */
import { modelInfo, sameModel } from '../rows/specialFormat'

export function ModelBadge({ model, session, dot }: { model: string | undefined; session?: string; dot?: boolean }) {
  if (!model) return null
  const { family, label } = modelInfo(model)
  const same = sameModel(model, session)
  const title = `Runs on ${model}${same ? ' (same as this session)' : ''}`
  if (dot) return <span className={`qf-ac__modeldot qf-ac__model--${family}`} title={title} aria-label={title} />
  return (
    <span className={`qf-ac__modelbadge qf-ac__model--${family}${same ? ' qf-ac__modelbadge--quiet' : ''}`} title={title}>
      <span className="qf-ac__modeldot" aria-hidden />
      {label}
    </span>
  )
}
