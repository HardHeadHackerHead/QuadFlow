/**
 * Choose who to play, and shape the agent opponents: their name, picture (which agent plays
 * them), personality, how much they talk and how hard they play, and their memory of you.
 * Everything here is what `quadflow chess join` briefs the agent with.
 */
import { useEffect, useState } from 'react'
import type { ModelInfo, PluginContext } from '@quadflow/plugin-api'
import { AGENT_LEVELS, recordText, TALK_LABELS, type OpponentsList, type OpponentSummary, type Result } from './model'
import { avatarFor, CHARACTER_AVATARS, opponentAvatar } from './pieces'

const PROVIDERS = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'any', label: 'Any agent' },
]

function err(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}

type Sort = 'strength' | 'record' | 'recent'

const played = (o: OpponentSummary) => o.record.wins + o.record.losses + o.record.draws
/** Score from the person's side, draws count half: 0–1, or null before the first game. */
const score = (o: OpponentSummary) => (played(o) ? (o.record.wins + o.record.draws / 2) / played(o) : null)

function sortOpponents(list: OpponentSummary[], sort: Sort): OpponentSummary[] {
  const out = [...list]
  if (sort === 'strength') out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  if (sort === 'record') out.sort((a, b) => (score(b) ?? -1) - (score(a) ?? -1) || played(b) - played(a))
  if (sort === 'recent') out.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || b.createdAt - a.createdAt)
  return out
}

/** "Opus 5.5": the model's label from the agent's model list, else a tidy version of the id. */
function modelName(id: string, labels: Record<string, string>): string {
  if (!id) return 'Default model'
  return labels[id] ?? id.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^\w/, (c) => c.toUpperCase())
}

export function OpponentDialog(props: {
  ctx: PluginContext
  /** "bot", or an agent opponent's id. */
  current: string
  botAvatar: string
  onPick: (choice: string) => void
  onClose: () => void
}) {
  const { ctx } = props
  const [list, setList] = useState<OpponentsList | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'forget' | 'delete' | null>(null)
  const [models, setModels] = useState<{ provider: string; list: ModelInfo[] } | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<Sort>('strength')

  // Model names for the cards, from both agents' model lists.
  useEffect(() => {
    for (const prov of ['claude-code', 'codex']) {
      void ctx.agents
        .models(prov)
        .then((list) => setLabels((l) => ({ ...l, ...Object.fromEntries(list.map((m) => [m.id, m.label])) })))
        .catch(() => undefined)
    }
  }, [ctx])

  useEffect(() => {
    void ctx.sidecar
      .request<OpponentsList>('opponents')
      .then(setList)
      .catch((e) => setError(err(e)))
  }, [ctx])

  const edit = list?.opponents.find((o) => o.id === editing) ?? null

  // The models the opponent's agent can be started with (the same list as the launch toolbar).
  const provider = edit?.provider ?? null
  useEffect(() => {
    if (!provider || provider === 'any' || models?.provider === provider) return
    void ctx.agents
      .models(provider)
      .then((list) => setModels({ provider, list: list.filter((m) => !m.deprecated) }))
      .catch(() => setModels({ provider, list: [] }))
  }, [ctx, provider, models?.provider])
  const modelList = models && models.provider === provider ? models.list : null

  const save = (patch: Partial<OpponentSummary>) => {
    if (!edit) return
    // Show the change at once; the sidecar validates and answers with the stored profile.
    setList((l) => (l ? { ...l, opponents: l.opponents.map((o) => (o.id === edit.id ? { ...o, ...patch } : o)) } : l))
    void ctx.sidecar
      .request<{ list: OpponentsList }>('saveOpponent', { id: edit.id, ...patch } as never)
      .then((r) => setList(r.list))
      .catch((e) => setError(err(e)))
  }

  const create = () => {
    const n = (list?.opponents.length ?? 0) + 1
    void ctx.sidecar
      .request<{ opponent: OpponentSummary; list: OpponentsList }>('newOpponent', { name: `Opponent ${n}`, provider: 'claude-code' })
      .then((r) => {
        setList(r.list)
        setEditing(r.opponent.id)
      })
      .catch((e) => setError(err(e)))
  }

  return (
    <div className="qfp-chess__scrim" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="qfp-chess__settings qfp-chess__opps" role="dialog" aria-label={edit ? `Edit ${edit.name}` : 'Choose your opponent'} onKeyDown={(e) => e.stopPropagation()}>
        <div className="qfp-chess__settingshead">
          {edit ? (
            <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={() => setEditing(null)}>
              ‹ Opponents
            </button>
          ) : (
            <strong>Choose your opponent</strong>
          )}
          <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={props.onClose}>
            Done
          </button>
        </div>

        {!list ? (
          <p className="qfp-chess__hint">{error ?? 'Loading…'}</p>
        ) : !edit ? (
          <>
            <Scoreboard opponents={list.opponents} onPick={(id) => props.onPick(id)} />
            <div className="qfp-chess__sortrow">
              <span className="qfp-chess__label">Rivals · {list.opponents.length}</span>
              <div className="qfp-chess__seg is-mini">
                {(['strength', 'record', 'recent'] as Sort[]).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={sort === k} className={sort === k ? 'is-on' : ''} onClick={() => setSort(k)}>
                    {k === 'strength' ? 'Strength' : k === 'record' ? 'Record' : 'Recent'}
                  </button>
                ))}
              </div>
            </div>
            <div className="qfp-chess__opplist">
              <OppRow
                avatar={props.botAvatar}
                name="Built-in bot"
                detail="Five levels, from beginner to strong. Set the level in Settings."
                on={props.current === 'bot'}
                onPick={() => props.onPick('bot')}
              />
              {sortOpponents(list.opponents, sort).map((o) => (
                <RivalCard key={o.id} o={o} model={modelName(o.model, labels)} on={props.current === o.id} onPick={() => props.onPick(o.id)} onEdit={() => setEditing(o.id)} />
              ))}
            </div>
            <button type="button" className="qfp-chess__btn" onClick={create}>
              + New agent opponent
            </button>
            <p className="qfp-chess__hint">
              Agent opponents are played by a coding agent through <code>quadflow chess</code>. They keep their character and remember your games, whichever session plays them.
            </p>
          </>
        ) : (
          <div className="qfp-chess__edit">
            <label className="qfp-chess__field">
              <span className="qfp-chess__label">Name</span>
              <input value={edit.name} maxLength={40} onChange={(e) => save({ name: e.target.value })} />
            </label>

            {Object.keys(CHARACTER_AVATARS).length > 0 && (
              <div className="qfp-chess__field">
                <span className="qfp-chess__label">Picture</span>
                <div className="qfp-chess__faces">
                  <button type="button" aria-pressed={!edit.avatar} title="The agent's own picture" className={!edit.avatar ? 'is-on' : ''} onClick={() => save({ avatar: '' })}>
                    <img src={avatarFor(edit.provider === 'any' ? null : edit.provider)} alt="The agent's picture" />
                  </button>
                  {Object.entries(CHARACTER_AVATARS).map(([id, url]) => (
                    <button key={id} type="button" aria-pressed={edit.avatar === id} title={id} className={edit.avatar === id ? 'is-on' : ''} onClick={() => save({ avatar: id })}>
                      <img src={url} alt={id} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="qfp-chess__field">
              <span className="qfp-chess__label">Played by</span>
              <div className="qfp-chess__provs">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={edit.provider === p.id}
                    className={`qfp-chess__prov${edit.provider === p.id ? ' is-on' : ''}`}
                    onClick={() => save({ provider: p.id, model: '' })}
                  >
                    <img src={avatarFor(p.id === 'any' ? null : p.id)} alt="" />
                    <small>{p.label}</small>
                  </button>
                ))}
              </div>
            </div>

            {edit.provider !== 'any' && (
              <label className="qfp-chess__field">
                <span className="qfp-chess__label">Model</span>
                <select value={edit.model} disabled={!modelList} onChange={(e) => save({ model: e.target.value })}>
                  <option value="">{modelList ? `Default${modelList.find((m) => m.isDefault) ? ` (${modelList.find((m) => m.isDefault)!.label})` : ''}` : 'Loading…'}</option>
                  {modelList?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {edit.model && modelList && !modelList.some((m) => m.id === edit.model) && <option value={edit.model}>{edit.model}</option>}
                </select>
              </label>
            )}

            <div className="qfp-chess__field">
              <span className="qfp-chess__label">Personality</span>
              <div className="qfp-chess__chips">
                {list.personas.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    title={p.description}
                    aria-pressed={edit.persona === p.id}
                    className={`qfp-chess__chip${edit.persona === p.id ? ' is-on' : ''}`}
                    onClick={() => save({ persona: p.id })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="qfp-chess__hint">{list.personas.find((p) => p.id === edit.persona)?.description}</p>
              <textarea
                rows={2}
                maxLength={600}
                value={edit.personaText}
                placeholder={edit.persona === 'custom' ? 'Describe who they are: how they talk, what they care about…' : 'Anything to add (optional): a catchphrase, a rivalry, a running joke…'}
                onChange={(e) => save({ personaText: e.target.value })}
              />
            </div>

            <div className="qfp-chess__field">
              <span className="qfp-chess__label">Talking</span>
              <div className="qfp-chess__seg">
                {Object.entries(TALK_LABELS).map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={edit.talk === id} className={edit.talk === id ? 'is-on' : ''} onClick={() => save({ talk: id })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="qfp-chess__field">
              <span className="qfp-chess__label">Strength · {AGENT_LEVELS[edit.level - 1]}</span>
              <div className="qfp-chess__seg">
                {AGENT_LEVELS.map((n, i) => (
                  <button key={n} type="button" role="radio" title={n} aria-checked={edit.level === i + 1} className={edit.level === i + 1 ? 'is-on' : ''} onClick={() => save({ level: i + 1 })}>
                    {i + 1}
                  </button>
                ))}
              </div>
              <p className="qfp-chess__hint">An agent plays on its own judgment; the level tells it how carefully to think.</p>
            </div>

            <div className="qfp-chess__field">
              <span className="qfp-chess__label">Memory</span>
              <p className="qfp-chess__hint">
                {edit.games === 0 ? 'No games yet.' : `${edit.games} game${edit.games === 1 ? '' : 's'} · ${recordText(edit.record)}`}
                {edit.notes.length > 0 && ` · ${edit.notes.length} note${edit.notes.length === 1 ? '' : 's'} it wrote about you`}
              </p>
              {edit.notes.length > 0 && (
                <ul className="qfp-chess__notes">
                  {edit.notes.slice(-5).map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
              {confirm ? (
                <div className="qfp-chess__confirm">
                  <span>{confirm === 'forget' ? 'Forget its record, game history, notes and chat?' : `Delete ${edit.name} and everything it remembers?`}</span>
                  <button
                    type="button"
                    className="qfp-chess__btn is-danger is-small"
                    onClick={() => {
                      const method = confirm === 'forget' ? 'forgetOpponent' : 'deleteOpponent'
                      setConfirm(null)
                      void ctx.sidecar
                        .request<OpponentsList>(method, { id: edit.id })
                        .then((l) => {
                          setList(l)
                          if (method === 'deleteOpponent') setEditing(null)
                        })
                        .catch((e) => setError(err(e)))
                    }}
                  >
                    {confirm === 'forget' ? 'Forget' : 'Delete'}
                  </button>
                  <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="qfp-chess__row2">
                  <button type="button" className="qfp-chess__btn is-small" disabled={edit.games === 0 && edit.notes.length === 0} onClick={() => setConfirm('forget')}>
                    Forget memory
                  </button>
                  <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={() => setConfirm('delete')}>
                    Delete opponent
                  </button>
                </div>
              )}
            </div>

            <button type="button" className="qfp-chess__btn is-primary" onClick={() => props.onPick(edit.id)}>
              Play {edit.name}
            </button>
          </div>
        )}
        {error && <p className="qfp-chess__error">{error}</p>}
      </div>
    </div>
  )
}

function OppRow(props: { avatar?: string; name: string; detail: string; on: boolean; onPick: () => void; onEdit?: () => void }) {
  return (
    <div className={`qfp-chess__opp${props.on ? ' is-on' : ''}`}>
      <button type="button" className="qfp-chess__opppick" onClick={props.onPick} aria-pressed={props.on}>
        <img src={props.avatar} alt="" />
        <span>
          <strong>{props.name}</strong>
          <small>{props.detail}</small>
        </span>
      </button>
      {props.onEdit && (
        <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={props.onEdit}>
          Edit
        </button>
      )}
    </div>
  )
}

function Pips({ level }: { level: number }) {
  return (
    <span className="qfp-chess__pips" title={`Strength: ${AGENT_LEVELS[level - 1]}`} aria-label={`Strength ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= level ? 'is-on' : ''} />
      ))}
    </span>
  )
}

const RESULT_LETTER: Record<Result, string> = { win: 'W', loss: 'L', draw: 'D' }

function Form({ form }: { form: Result[] }) {
  const last = form.slice(-5)
  return (
    <span className="qfp-chess__form" aria-label={`Last games: ${last.join(', ')}`}>
      {Array.from({ length: 5 }, (_, i) => {
        const r = last[i - (5 - last.length)]
        return <i key={i} className={r ? `is-${r}` : ''} title={r} />
      })}
    </span>
  )
}

function RivalCard(props: { o: OpponentSummary; model: string; on: boolean; onPick: () => void; onEdit: () => void }) {
  const { o } = props
  const n = played(o)
  const pct = score(o)
  const hot = o.streak && o.streak.n >= 2 && o.streak.kind !== 'draw' ? o.streak : null
  return (
    <div className={`qfp-chess__rival${props.on ? ' is-on' : ''} is-lv${o.level}`}>
      <button type="button" className="qfp-chess__rivalpick" onClick={props.onPick} aria-pressed={props.on} title={`Play ${o.name}`}>
        <span className="qfp-chess__rivalface">
          <img src={opponentAvatar(o)} alt="" />
          {o.provider !== 'any' && <img className="qfp-chess__rivalprov" src={avatarFor(o.provider)} alt={o.provider} />}
        </span>
        <span className="qfp-chess__rivalmain">
          <strong>
            {o.name}
            {hot && (
              <em className={`qfp-chess__streak is-${hot.kind}`} title={`${hot.n} ${hot.kind === 'win' ? 'wins' : 'losses'} in a row`}>
                {hot.kind === 'win' ? '\u{1F525}' : '\u{1F480}'} {RESULT_LETTER[hot.kind]}
                {hot.n}
              </em>
            )}
          </strong>
          <small>
            <span className="qfp-chess__modelchip">{props.model}</span>
            {o.personaLabel}
          </small>
          <Pips level={o.level} />
        </span>
        <span className="qfp-chess__rivalstats">
          {n === 0 ? (
            <span className="qfp-chess__newrival">New rival</span>
          ) : (
            <>
              <span className="qfp-chess__wld">
                <b className="is-win">{o.record.wins}</b>
                <b className="is-draw">{o.record.draws}</b>
                <b className="is-loss">{o.record.losses}</b>
              </span>
              <span className="qfp-chess__bar" title={`${Math.round((pct ?? 0) * 100)}% score`}>
                <i className="is-win" style={{ flexGrow: o.record.wins }} />
                <i className="is-draw" style={{ flexGrow: o.record.draws }} />
                <i className="is-loss" style={{ flexGrow: o.record.losses }} />
              </span>
              <Form form={o.form} />
            </>
          )}
        </span>
      </button>
      <button type="button" className="qfp-chess__btn is-ghost is-small" onClick={props.onEdit}>
        Edit
      </button>
    </div>
  )
}

/** Your record against all agent opponents, with the rivalries worth knowing about. */
function Scoreboard({ opponents, onPick }: { opponents: OpponentSummary[]; onPick: (id: string) => void }) {
  const t = opponents.reduce((a, o) => ({ w: a.w + o.record.wins, l: a.l + o.record.losses, d: a.d + o.record.draws }), { w: 0, l: 0, d: 0 })
  const total = t.w + t.l + t.d
  const playedOnes = opponents.filter((o) => played(o) > 0)
  // Nemesis: the one you score worst against (at least one loss). Punching bag: the best (a win).
  const nemesis = [...playedOnes].filter((o) => o.record.losses > 0).sort((a, b) => (score(a) ?? 0) - (score(b) ?? 0) || b.record.losses - a.record.losses)[0]
  const bag = [...playedOnes].filter((o) => o.record.wins > 0 && o !== nemesis).sort((a, b) => (score(b) ?? 0) - (score(a) ?? 0) || b.record.wins - a.record.wins)[0]
  const unbeaten = opponents.filter((o) => o.record.wins === 0).sort((a, b) => b.level - a.level)[0]
  const pct = total ? Math.round(((t.w + t.d / 2) / total) * 100) : 0
  const tag = (label: string, o: OpponentSummary | undefined, text: (o: OpponentSummary) => string, cls: string) =>
    o && (
      <button type="button" className={`qfp-chess__tag ${cls}`} onClick={() => onPick(o.id)} title={`Play ${o.name}`}>
        <img src={opponentAvatar(o)} alt="" />
        <span>
          <small>{label}</small>
          <strong>{o.name}</strong>
          <small>{text(o)}</small>
        </span>
      </button>
    )
  return (
    <div className="qfp-chess__board-score">
      <div className="qfp-chess__ring" style={{ ['--p' as string]: `${pct}` }} title={total ? `You score ${pct}% against agents` : 'No games yet'}>
        <span>
          <strong>{total ? `${pct}%` : '–'}</strong>
          <small>{total ? `${total} game${total === 1 ? '' : 's'}` : 'no games'}</small>
        </span>
      </div>
      <div className="qfp-chess__scoreside">
        <div className="qfp-chess__totals">
          <span className="is-win">
            <b>{t.w}</b> won
          </span>
          <span className="is-draw">
            <b>{t.d}</b> drawn
          </span>
          <span className="is-loss">
            <b>{t.l}</b> lost
          </span>
        </div>
        <div className="qfp-chess__tags">
          {tag('Nemesis', nemesis, (o) => `you ${o.record.wins}–${o.record.losses}`, 'is-loss')}
          {tag('Punching bag', bag, (o) => `you ${o.record.wins}–${o.record.losses}`, 'is-win')}
          {!nemesis && tag('Unbeaten', unbeaten, (o) => `${AGENT_LEVELS[o.level - 1]} · beat them`, 'is-draw')}
        </div>
      </div>
    </div>
  )
}
