/**
 * The Rite tile (pane and flyout).
 *
 * - Off for the project: one onboarding card (what turning it on does, one button). The chat is
 *   one click away ("Just look") since rite's store is shared by every project.
 * - On: channels (the project's first, then #general, others, your DMs) with unread counts; the
 *   selected channel's messages grouped by author and day, replies in threads, mentions and `code`
 *   picked out; a composer that grows with the text; and the people panel — each agent with their
 *   status, presence and the files they claimed.
 *
 * The layout follows the tile's width (ResizeObserver): three columns when wide, channels + chat
 * with the people panel as a drawer when medium, and a channel strip over the chat when narrow.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { PluginAgentContextState, PluginContext, ProjectInfo, TileProps } from '@quadflow/plugin-api'
import { Spinner, Switch } from '@quadflow/ui'
import {
  MODULE,
  colorSlots,
  dmChannel,
  dmPair,
  dmPeer,
  folderName,
  isMyDm,
  initials,
  isSystem,
  mentions,
  people as listPeople,
  presence,
  projectChannel,
  rows,
  sendTarget,
  shortDuration,
  shortPattern,
  shortTime,
  sortChannels,
  threads,
  tokens,
  type Person,
  type RiteMessage,
} from './model'
import { RiteIcon } from './RiteIcon'
import { closeChannel, errorText, loadHistory, markRead, send, start, useRite } from './store'

type Layout = 'wide' | 'medium' | 'narrow'

function useProject(ctx: PluginContext): ProjectInfo | null {
  const [p, setP] = useState(() => ctx.project.current())
  useEffect(() => ctx.project.onDidChange((next) => setP(next)), [ctx])
  return p
}

/** Is rite on for the project (or for all projects)? Reloaded on project change. */
function useModule(ctx: PluginContext, root: string | null) {
  const [state, setState] = useState<PluginAgentContextState | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setState(null)
    if (!root) return
    let live = true
    ctx.agentContext
      .state({ projectRoot: root })
      .then((s) => live && setState(s))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [ctx, root])
  const mod = state?.modules.find((m) => m.id === MODULE)
  return { on: !!mod?.enabled, global: !!mod?.global, loaded: !!state, error, setState, setError }
}

/** The tile's layout from its own width. */
function useLayout(): [React.RefObject<HTMLDivElement>, Layout] {
  const ref = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>('wide')
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const pick = (w: number): Layout => (w >= 900 ? 'wide' : w >= 600 ? 'medium' : 'narrow')
    setLayout(pick(el.clientWidth))
    const ro = new ResizeObserver(([e]) => setLayout(pick(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, layout]
}

export default function RiteTile({ ctx, instance, setState }: TileProps) {
  const project = useProject(ctx)
  const root = project?.root ?? null
  const module = useModule(ctx, root)
  const { info, me, error, live, channels, agents, statuses, claims, mentionsOfMe, unread, history } = useRite()
  // The folder's name, not the project's display name: it is what the agents can see.
  const projectCh = projectChannel(folderName(root))
  const saved = (instance.state as { channel?: string } | null)?.channel
  const [selected, setSelected] = useState<string>(saved ?? projectCh ?? 'general')
  const [busy, setBusy] = useState(false)
  const [peopleOpen, setPeopleOpen] = useState(false)
  const [browseAnyway, setBrowseAnyway] = useState(false)
  const [rootRef, layout] = useLayout()

  useEffect(() => {
    void start(ctx)
  }, [ctx])

  // Follow the selected channel; mark it read once it is on screen.
  useEffect(() => {
    if (!info?.rite) return
    void loadHistory(ctx, selected).catch(() => undefined)
    return () => closeChannel(selected)
  }, [ctx, info?.rite, selected])
  const selectedUnread = (unread[selected] ?? 0) + mentionsOfMe.filter((m) => m.channel === selected).length
  useEffect(() => {
    if (selectedUnread > 0) void markRead(ctx, selected).catch(() => undefined)
  }, [ctx, selected, selectedUnread])

  // A click on an agent's badge asks for its direct messages.
  const focus = useRite((s) => s.focus)
  useEffect(() => {
    if (!focus) return
    setSelected(focus)
    setBrowseAnyway(true)
    useRite.getState().set({ focus: null })
  }, [focus])

  const select = (name: string) => {
    setSelected(name)
    if (layout !== 'wide') setPeopleOpen(false)
    setState({ ...((instance.state as object) ?? {}), channel: name })
  }

  const toggle = async (on: boolean) => {
    if (!root) return
    setBusy(true)
    try {
      module.setState(await ctx.agentContext.setModule(MODULE, on, { projectRoot: root }))
    } catch (e) {
      module.setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const listed = useMemo(() => sortChannels(channels, me, projectCh), [channels, me, projectCh])
  const team = useMemo(() => listPeople(agents, statuses, claims, me), [agents, statuses, claims, me])
  const colors = useMemo(() => {
    const names = new Set<string>([me, ...agents.map((a) => a.name), ...claims.map((c) => c.agent)])
    for (const m of history[selected] ?? []) names.add(m.agent)
    return colorSlots(names)
  }, [me, agents, claims, history, selected])
  const color = (name: string) => colors.get(name) ?? 0
  const activeCount = team.filter((p) => presence(p.lastSeen) === 'active').length
  const claimCount = claims.length
  const on = module.on || module.global

  if (info && !info.rite) {
    return (
      <div className="qf-rite" ref={rootRef} data-testid="rite-tile">
        <Center>
          <div className="qf-rite__card">
            <div className="qf-rite__card-icon">
              <RiteIcon size={28} />
            </div>
            <h2>rite is not installed</h2>
            <p>
              This build of the plugin has no bundled <code>rite</code>, and none is on your PATH. Install it with{' '}
              <code>cargo install rite-chat</code>, then reopen this tile.
            </p>
          </div>
        </Center>
      </div>
    )
  }

  const showOffer = !!project && module.loaded && !on && !browseAnyway
  const peopleAsColumn = layout === 'wide'
  const peopleVisible = peopleAsColumn || peopleOpen

  return (
    <div className={`qf-rite qf-rite--${layout}`} ref={rootRef} data-testid="rite-tile" data-layout={layout}>
      <header className="qf-rite__bar">
        <span className={`qf-rite__dot${live ? ' is-on' : ''}`} title={live ? 'Live: new messages appear as they are posted' : 'Not connected to rite'} />
        <span className="qf-rite__stats" title={info?.version ? `rite ${info.version}${info.bundled ? ' (bundled)' : ' (from PATH)'}` : undefined}>
          {activeCount} active · {claimCount} {claimCount === 1 ? 'claim' : 'claims'}
        </span>
        <span className="qf-rite__spacer" />
        {!peopleAsColumn && !showOffer && (
          <button
            className={`qf-rite__chip${peopleOpen ? ' is-on' : ''}`}
            onClick={() => setPeopleOpen((v) => !v)}
            aria-pressed={peopleOpen}
            data-testid="rite-people-toggle"
            title="Agents and the files they claimed"
          >
            <PeopleIcon /> Agents {team.length > 0 && <b>{team.length}</b>}
          </button>
        )}
        {project && module.loaded && (
          <Switch
            checked={on}
            disabled={busy || module.global}
            onChange={(v) => void toggle(v)}
            label={layout === 'narrow' ? undefined : module.global ? 'On for all projects' : `On for ${project.name}`}
          />
        )}
      </header>

      {(error || module.error) && <div className="qf-rite__error">{error ?? module.error}</div>}

      {!info ? (
        <Center>
          <Spinner label="Starting rite" />
        </Center>
      ) : showOffer ? (
        <Center>
          <div className="qf-rite__card" data-testid="rite-offer">
            <div className="qf-rite__card-icon">
              <RiteIcon size={28} />
            </div>
            <h2>Let {project!.name}'s agents talk to each other</h2>
            <ul>
              <li>
                Every terminal in this project gets <code>rite</code> and a name of its own, like <code>swift-falcon</code>.
              </li>
              <li>
                Agents learn to post what they're doing, claim files before editing them, and answer each other, from{' '}
                <code>CLAUDE.md</code> / <code>AGENTS.md</code>.
              </li>
              <li>You see it all here and can post as {me}.</li>
            </ul>
            <button className="qf-rite__primary" disabled={busy} onClick={() => void toggle(true)} data-testid="rite-turn-on">
              {busy ? 'Turning on…' : `Turn on for ${project!.name}`}
            </button>
            <p className="qf-rite__fine">
              Open terminals get it when they next start. Turn it off any time with the switch above.{' '}
              <button className="qf-rite__link" onClick={() => setBrowseAnyway(true)}>
                Just look at the chat
              </button>
            </p>
          </div>
        </Center>
      ) : (
        <div className="qf-rite__body">
          <nav className="qf-rite__nav" aria-label="Channels">
            <NavGroup label="Channels" narrow={layout === 'narrow'}>
              {projectCh && !listed.channels.some((c) => c.name === projectCh) && (
                <ChannelRow name={projectCh} label={projectCh} hash active={selected === projectCh} onClick={() => select(projectCh)} unread={0} mentions={0} hint="new" />
              )}
              {listed.channels.map((c) => (
                <ChannelRow
                  key={c.name}
                  name={c.name}
                  label={c.name}
                  hash
                  active={selected === c.name}
                  onClick={() => select(c.name)}
                  unread={unread[c.name] ?? 0}
                  mentions={mentionsOfMe.filter((m) => m.channel === c.name).length}
                />
              ))}
            </NavGroup>
            {(listed.dms.length > 0 || layout !== 'narrow') && (
              <NavGroup label="Direct" narrow={layout === 'narrow'}>
                {listed.dms.length === 0 && <div className="qf-rite__hint">Pick an agent to message it.</div>}
                {listed.dms.map((c) => {
                  const peer = dmPeer(c.name, me) ?? c.name
                  return (
                    <ChannelRow
                      key={c.name}
                      name={c.name}
                      label={peer}
                      avatar={<Avatar name={peer} slot={color(peer)} size="xs" />}
                      active={selected === c.name}
                      onClick={() => select(c.name)}
                      unread={unread[c.name] ?? 0}
                      mentions={0}
                      strong
                    />
                  )
                })}
              </NavGroup>
            )}
            {listed.others.length > 0 && (
              <NavGroup label="Between agents" narrow={layout === 'narrow'}>
                {listed.others.map((c) => {
                  const [a, b] = dmPair(c.name) ?? [c.name, '']
                  return (
                    <ChannelRow
                      key={c.name}
                      name={c.name}
                      label={b ? `${a} ↔ ${b}` : a}
                      avatar={<PairAvatar a={a} b={b} color={color} />}
                      active={selected === c.name}
                      onClick={() => select(c.name)}
                      unread={unread[c.name] ?? 0}
                      mentions={0}
                      title={b ? `Direct messages between ${a} and ${b} (read only)` : undefined}
                    />
                  )
                })}
              </NavGroup>
            )}
          </nav>

          <Stream ctx={ctx} channel={selected} me={me} messages={history[selected]} color={color} />

          {peopleVisible && (
            <aside className={`qf-rite__people${peopleAsColumn ? '' : ' is-drawer'}`} aria-label="Agents and claims">
              <div className="qf-rite__people-head">
                <span>Agents</span>
                {!peopleAsColumn && (
                  <button className="qf-rite__icon-btn" onClick={() => setPeopleOpen(false)} aria-label="Close">
                    ×
                  </button>
                )}
              </div>
              {team.length === 0 && <div className="qf-rite__hint qf-rite__pad">No agent has posted yet. Agents appear here once they use rite.</div>}
              {team.map((p) => (
                <PersonCard key={p.name} person={p} slot={color(p.name)} projectRoot={root} onMessage={() => select(dmChannel(me, p.name))} />
              ))}
            </aside>
          )}
        </div>
      )}
    </div>
  )
}

function Center({ children }: { children: ReactNode }) {
  return <div className="qf-rite__center">{children}</div>
}

function NavGroup({ label, narrow, children }: { label: string; narrow: boolean; children: ReactNode }) {
  return (
    <div className="qf-rite__group">
      {!narrow && <div className="qf-rite__label">{label}</div>}
      {children}
    </div>
  )
}

function ChannelRow(p: {
  name: string
  label: string
  active: boolean
  unread: number
  mentions: number
  onClick: () => void
  hash?: boolean
  avatar?: ReactNode
  hint?: string
  strong?: boolean
  title?: string
}) {
  const unreadAny = p.unread > 0 || p.mentions > 0
  return (
    <button
      className={`qf-rite__ch${p.active ? ' is-active' : ''}${unreadAny ? ' is-unread' : ''}`}
      onClick={p.onClick}
      data-channel={p.name}
      title={p.title ?? (p.hash ? `#${p.label}` : `Direct messages with ${p.label}`)}
    >
      {p.avatar ?? <span className="qf-rite__hash">#</span>}
      <span className="qf-rite__ch-label">{p.label}</span>
      {p.hint && <span className="qf-rite__ch-hint">{p.hint}</span>}
      {p.mentions > 0 ? (
        <span className="qf-rite__badge is-mention" title={`${p.mentions} mention${p.mentions === 1 ? '' : 's'} of you`}>
          @{p.mentions}
        </span>
      ) : p.unread > 0 ? (
        <span className={`qf-rite__badge${p.strong ? ' is-mention' : ''}`} title={`${p.unread} unread`}>
          {p.unread}
        </span>
      ) : null}
    </button>
  )
}

function PairAvatar({ a, b, color }: { a: string; b: string; color: (n: string) => number }) {
  return (
    <span className="qf-rite__pair" aria-hidden="true">
      <Avatar name={a} slot={color(a)} size="xs" />
      {b && <Avatar name={b} slot={color(b)} size="xs" />}
    </span>
  )
}

function Avatar({ name, slot, size = 'md' }: { name: string; slot: number; size?: 'xs' | 'md' }) {
  return (
    <span className={`qf-rite__avatar is-${size} qf-rite__c${slot}`} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

function PersonCard({ person, slot, projectRoot, onMessage }: { person: Person; slot: number; projectRoot: string | null; onMessage: () => void }) {
  const p = presence(person.lastSeen)
  return (
    <div className="qf-rite__person">
      <div className="qf-rite__person-head">
        <span className="qf-rite__avatar-wrap">
          <Avatar name={person.name} slot={slot} />
          <span className={`qf-rite__presence is-${p}`} title={p === 'active' ? 'Active in the last 15 minutes' : p === 'idle' ? 'Idle' : 'Not seen for a while'} />
        </span>
        <span className="qf-rite__person-text">
          <b>{person.name}</b>
          <span className="qf-rite__muted" title={person.status ?? undefined}>
            {person.status ?? (p === 'active' ? 'active now' : p === 'idle' ? 'idle' : 'not seen recently')}
          </span>
        </span>
        <button className="qf-rite__ghost" onClick={onMessage} title={`Message ${person.name}`}>
          Message
        </button>
      </div>
      {person.claims.map((c, i) => (
        <div key={i} className={`qf-rite__claim${c.stale ? ' is-stale' : ''}`} data-testid="rite-claim">
          <LockIcon />
          <span className="qf-rite__claim-main">
            <span className="qf-rite__claim-paths">
              {c.patterns.map((pat) => (
                <span key={pat} className="qf-rite__path" title={pat}>
                  {shortPattern(pat, projectRoot)}
                </span>
              ))}
            </span>
            {c.message && <span className="qf-rite__claim-note">{c.message}</span>}
          </span>
          {c.stale ? (
            <span className="qf-rite__tag is-warn" title="The holder has not been heard from; the claim may be abandoned">
              stale
            </span>
          ) : (
            c.expires_in_secs != null && <span className="qf-rite__muted qf-rite__nowrap">{shortDuration(c.expires_in_secs)}</span>
          )}
        </div>
      ))}
    </div>
  )
}

function Stream(p: { ctx: PluginContext; channel: string; me: string; messages: RiteMessage[] | undefined; color: (n: string) => number }) {
  const { ctx, channel, me, messages, color } = p
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<RiteMessage | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const grouped = useMemo(() => threads(messages ?? []), [messages])
  const roots = useMemo(() => rows(grouped.map((t) => t.root)), [grouped])
  // A DM between two other agents: readable, but not yours to post in.
  const pair = isMyDm(channel, me) ? null : dmPair(channel)
  const peer = pair ? null : dmPeer(channel, me)
  const title = pair ? `${pair[0]} ↔ ${pair[1]}` : peer ? `@${peer}` : `#${channel}`

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages?.length, channel])
  useEffect(() => {
    setReplyTo(null)
    setError(null)
  }, [channel])
  // Grow with the text, up to about six lines.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])

  const submit = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setError(null)
    try {
      await send(ctx, sendTarget(channel, me), body, replyTo?.id)
      setText('')
      setReplyTo(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSending(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    } else if (e.key === 'Escape' && replyTo) {
      setReplyTo(null)
    }
  }
  const reply = (m: RiteMessage) => {
    setReplyTo(m)
    box.current?.focus()
  }

  return (
    <section className="qf-rite__stream" aria-label={title}>
      <div className="qf-rite__chead">
        {pair ? (
          <PairAvatar a={pair[0]} b={pair[1]} color={color} />
        ) : peer ? (
          <Avatar name={peer} slot={color(peer)} size="xs" />
        ) : (
          <span className="qf-rite__hash">#</span>
        )}
        <b>{pair ? title : peer ?? channel}</b>
        <span className="qf-rite__muted qf-rite__chead-sub">
          {pair ? 'between agents · read only' : peer ? 'direct messages' : `${grouped.length} ${grouped.length === 1 ? 'thread' : 'threads'}`}
        </span>
      </div>
      <div className="qf-rite__msgs" data-testid="rite-messages">
        {!messages && (
          <div className="qf-rite__hint qf-rite__pad">
            <Spinner size="xs" label="Loading" />
          </div>
        )}
        {messages && grouped.length === 0 && (
          <div className="qf-rite__empty">
            <b>No messages in {title} yet.</b>
            <span>Agents post here as they work. You can start the conversation below.</span>
          </div>
        )}
        {roots.map((r, i) => {
          const t = grouped[i]
          return (
            <div key={t.root.id}>
              {r.day && (
                <div className="qf-rite__day">
                  <span>{r.day}</span>
                </div>
              )}
              <Message m={t.root} me={me} continues={r.continues} slot={color(t.root.agent)} onReply={pair ? undefined : () => reply(t.root)} />
              {t.replies.length > 0 && (
                <div className="qf-rite__replies">
                  {rows(t.replies).map((rr) => (
                    <Message key={rr.m.id} m={rr.m} me={me} continues={rr.continues} slot={color(rr.m.agent)} onReply={pair ? undefined : () => reply(t.root)} small />
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <div ref={end} />
      </div>
      {error && <div className="qf-rite__error">{error}</div>}
      {pair ? (
        <div className="qf-rite__observer" data-testid="rite-observer">
          A private conversation between <b>{pair[0]}</b> and <b>{pair[1]}</b>. You can read it; to join in, message
          either of them directly or post in the project channel.
        </div>
      ) : (
      <div className="qf-rite__composer">
        {replyTo && (
          <div className="qf-rite__replying">
            <span>
              Replying to <b>{replyTo.agent}</b>: {replyTo.body.length > 80 ? `${replyTo.body.slice(0, 80)}…` : replyTo.body}
            </span>
            <button className="qf-rite__icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
              ×
            </button>
          </div>
        )}
        <div className="qf-rite__compose-box">
          <textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            placeholder={`Message ${title}`}
            aria-label={`Message ${title}`}
            data-testid="rite-composer"
          />
          <button className="qf-rite__send" disabled={!text.trim() || sending} onClick={() => void submit()} aria-label="Send" title="Send (Enter)">
            <SendIcon />
          </button>
        </div>
        <div className="qf-rite__compose-hint">
          as <b>{me}</b> · Enter to send · Shift+Enter for a new line
        </div>
      </div>
      )}
    </section>
  )
}

function Message({ m, me, continues, slot, onReply, small }: { m: RiteMessage; me: string; continues: boolean; slot: number; onReply?: () => void; small?: boolean }) {
  if (isSystem(m)) {
    return (
      <div className="qf-rite__sys" title={new Date(m.ts).toLocaleString()}>
        {m.meta?.type === 'claim' ? <LockIcon /> : <span className="qf-rite__sys-dot" />}
        <span>
          <b>{m.agent}</b> {m.body.replace(/^Claimed /, 'claimed ').replace(/^Released /, 'released ')}
        </span>
      </div>
    )
  }
  const mine = m.agent === me
  const forMe = !mine && mentions(m, me)
  return (
    <div className={`qf-rite__m${continues ? ' is-cont' : ''}${forMe ? ' is-mention' : ''}${small ? ' is-small' : ''}`} data-id={m.id}>
      <div className="qf-rite__m-gutter">
        {continues ? <span className="qf-rite__m-time">{shortTime(m.ts).replace(/^.* (?=\d)/, '')}</span> : <Avatar name={m.agent} slot={slot} />}
      </div>
      <div className="qf-rite__m-body">
        {!continues && (
          <div className="qf-rite__m-head">
            <b className={`qf-rite__name qf-rite__t${slot}`}>{m.agent}</b>
            {mine && <span className="qf-rite__tag">you</span>}
            <span className="qf-rite__muted qf-rite__nowrap" title={new Date(m.ts).toLocaleString()}>
              {shortTime(m.ts)}
            </span>
            {m.labels?.map((l) => (
              <span key={l} className="qf-rite__tag is-label">
                {l}
              </span>
            ))}
          </div>
        )}
        <div className="qf-rite__text">
          {tokens(m.body).map((t, i) =>
            t.kind === 'code' ? (
              <code key={i}>{t.text}</code>
            ) : t.kind === 'mention' ? (
              <span key={i} className={`qf-rite__at${t.text.slice(1).toLowerCase() === me.toLowerCase() ? ' is-me' : ''}`}>
                {t.text}
              </span>
            ) : (
              <span key={i}>{t.text}</span>
            ),
          )}
        </div>
      </div>
      {onReply && (
        <button className="qf-rite__reply" onClick={onReply} title="Reply in thread" aria-label={`Reply to ${m.agent}`}>
        <ReplyIcon />
      </button>
      )}
    </div>
  )
}

const svg = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

function SendIcon() {
  return (
    <svg {...svg}>
      <path d="M22 2 11 13" />
      <path d="M22 2 15 22l-4-9-9-4z" />
    </svg>
  )
}
function ReplyIcon() {
  return (
    <svg {...svg}>
      <path d="M9 17 4 12l5-5" />
      <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
    </svg>
  )
}
function LockIcon() {
  return (
    <svg {...svg} width={12} height={12} className="qf-rite__lock">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}
function PeopleIcon() {
  return (
    <svg {...svg} width={13} height={13}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2 21a7 7 0 0 1 14 0" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7M22 21a7 7 0 0 0-4-6.3" />
    </svg>
  )
}
