/**
 * The Rite tile (pane and flyout): the switch that turns rite on for the project, then the chat —
 * channels and your DMs, the selected channel's messages grouped into threads with a box to post
 * as yourself, and the agents and the files they claimed. A narrow tile stacks the columns.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { PluginAgentContextState, PluginContext, ProjectInfo, TileProps } from '@quadflow/plugin-api'
import { Badge, Button, EmptyState, Spinner, Switch } from '@quadflow/ui'
import {
  MODULE,
  colorSlot,
  dmChannel,
  dmPeer,
  folderName,
  initials,
  isSystem,
  mentions,
  projectChannel,
  sendTarget,
  shortDuration,
  shortPattern,
  shortTime,
  sortChannels,
  threads,
  type RiteMessage,
} from './model'
import { RiteIcon } from './RiteIcon'
import { closeChannel, errorText, loadHistory, markRead, send, start, useRite } from './store'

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

export default function RiteTile({ ctx, instance, setState }: TileProps) {
  const project = useProject(ctx)
  const root = project?.root ?? null
  const module = useModule(ctx, root)
  const { info, me, error, live, channels, agents, statuses, claims, mentionsOfMe, history } = useRite()
  // The folder's name, not the project's display name: it is what the agents can see.
  const projectCh = projectChannel(folderName(root))
  const saved = (instance.state as { channel?: string } | null)?.channel
  const [selected, setSelected] = useState<string>(saved ?? projectCh ?? 'general')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void start(ctx)
  }, [ctx])

  // Follow the selected channel; mark it read when it holds mentions of you.
  useEffect(() => {
    if (!info?.rite) return
    void loadHistory(ctx, selected).catch(() => undefined)
    return () => closeChannel(selected)
  }, [ctx, info?.rite, selected])
  useEffect(() => {
    if (mentionsOfMe.some((m) => m.channel === selected)) void markRead(ctx, selected).catch(() => undefined)
  }, [ctx, mentionsOfMe, selected])

  const select = (name: string) => {
    setSelected(name)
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
  const unread = (name: string) => mentionsOfMe.filter((m) => m.channel === name).length
  const activeAgents = agents.filter((a) => a.active !== false && a.name !== me)

  if (info && !info.rite) {
    return (
      <div className="qf-rite qf-rite--center" data-testid="rite-tile">
        <EmptyState
          icon={<RiteIcon size={36} />}
          title="rite is not installed"
          description={
            <>
              This build of the plugin has no bundled <code>rite</code> and none is on your PATH. Install it with{' '}
              <code>cargo install rite-chat</code>, then reopen this tile.
            </>
          }
        />
      </div>
    )
  }

  return (
    <div className="qf-rite" data-testid="rite-tile">
      <header className="qf-rite__header">
        <RiteIcon size={16} />
        <span className="qf-rite__title">Rite</span>
        {info?.version && (
          <Badge tone="neutral" title={info.rite ?? undefined}>
            rite {info.version}
            {info.bundled ? '' : ' · PATH'}
          </Badge>
        )}
        <span className={`qf-rite__live${live ? ' is-on' : ''}`} title={live ? 'Live' : 'Not connected'} />
        <span className="qf-rite__muted">{activeAgents.length} agents</span>
        <span className="qf-rite__spacer" />
        {project && module.loaded && (
          <Switch
            checked={module.on || module.global}
            disabled={busy || module.global}
            onChange={(v) => void toggle(v)}
            label={module.global ? 'On for all projects' : `On for ${project.name}`}
          />
        )}
      </header>

      {(error || module.error) && <div className="qf-rite__error">{error ?? module.error}</div>}

      {project && module.loaded && !module.on && !module.global && (
        <div className="qf-rite__offer" data-testid="rite-offer">
          <div>
            <b>Let {project.name}'s agents talk to each other.</b> Turning rite on gives every terminal in this project{' '}
            <code>rite</code> on its PATH and a name of its own, and adds rite's instructions to <code>CLAUDE.md</code> /{' '}
            <code>AGENTS.md</code>. Agents started before that pick it up the next time their terminal starts.
          </div>
          <Button variant="primary" size="sm" loading={busy} onClick={() => void toggle(true)}>
            Turn on for {project.name}
          </Button>
        </div>
      )}

      {!info ? (
        <div className="qf-rite--center">
          <Spinner label="Starting rite" />
        </div>
      ) : (
        <div className="qf-rite__body">
          <nav className="qf-rite__channels" aria-label="Channels">
            <div className="qf-rite__sec">Channels</div>
            {projectCh && !listed.channels.some((c) => c.name === projectCh) && (
              <ChannelRow name={projectCh} label={`# ${projectCh}`} hint="new" active={selected === projectCh} onClick={() => select(projectCh)} count={0} />
            )}
            {listed.channels.map((c) => (
              <ChannelRow key={c.name} name={c.name} label={`# ${c.name}`} active={selected === c.name} onClick={() => select(c.name)} count={unread(c.name)} />
            ))}
            <div className="qf-rite__sec">Direct</div>
            {listed.dms.length === 0 && <div className="qf-rite__muted qf-rite__pad">Click an agent to message it.</div>}
            {listed.dms.map((c) => (
              <ChannelRow key={c.name} name={c.name} label={`@ ${dmPeer(c.name, me)}`} active={selected === c.name} onClick={() => select(c.name)} count={unread(c.name)} />
            ))}
            <div className="qf-rite__sec">You</div>
            <div className="qf-rite__muted qf-rite__pad">
              posting as <b className="qf-rite__strong">{me}</b>
            </div>
          </nav>

          <Stream ctx={ctx} channel={selected} me={me} messages={history[selected]} projectRoot={root} />

          <aside className="qf-rite__side">
            <div className="qf-rite__sec">Agents</div>
            {activeAgents.length === 0 && <div className="qf-rite__muted qf-rite__pad">No agent has posted yet.</div>}
            {activeAgents.map((a) => {
              const status = statuses.find((s) => s.agent === a.name && s.active !== false)
              return (
                <button key={a.name} className="qf-rite__agent" onClick={() => select(dmChannel(me, a.name))} title={`Message ${a.name}`}>
                  <span className={`qf-rite__avatar qf-rite__c${colorSlot(a.name)}`}>{initials(a.name)}</span>
                  <span className="qf-rite__agent-text">
                    <b>{a.name}</b>
                    {status && <span className="qf-rite__muted">{status.message}</span>}
                  </span>
                </button>
              )
            })}
            <div className="qf-rite__sec">Claims</div>
            {claims.length === 0 && <div className="qf-rite__muted qf-rite__pad">No files claimed.</div>}
            {claims.map((c, i) => (
              <div key={`${c.agent}-${i}`} className={`qf-rite__claim${c.stale ? ' is-stale' : ''}`} data-testid="rite-claim">
                {c.patterns.map((p) => (
                  <code key={p} title={p}>
                    {shortPattern(p, root)}
                  </code>
                ))}
                <div className="qf-rite__claim-meta">
                  {c.stale && <Badge tone="warning">stale</Badge>}
                  <span>{c.agent}</span>
                  {c.expires_in_secs != null && <span>· {shortDuration(c.expires_in_secs)} left</span>}
                  {c.message && <span>· {c.message}</span>}
                  {c.agent !== me && (
                    <button className="qf-rite__link" onClick={() => select(dmChannel(me, c.agent))} title={`Ask ${c.agent} about this claim`}>
                      Ask
                    </button>
                  )}
                </div>
              </div>
            ))}
          </aside>
        </div>
      )}
    </div>
  )
}

function ChannelRow(p: { name: string; label: string; active: boolean; count: number; hint?: string; onClick: () => void }) {
  return (
    <button className={`qf-rite__ch${p.active ? ' is-active' : ''}`} onClick={p.onClick} data-channel={p.name}>
      <span className="qf-rite__ch-label">{p.label}</span>
      {p.hint && <span className="qf-rite__muted">{p.hint}</span>}
      {p.count > 0 && <span className="qf-rite__count">@{p.count}</span>}
    </button>
  )
}

function Stream(p: { ctx: PluginContext; channel: string; me: string; messages: RiteMessage[] | undefined; projectRoot: string | null }) {
  const { ctx, channel, me, messages } = p
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<RiteMessage | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const grouped = useMemo(() => threads(messages ?? []), [messages])
  const peer = dmPeer(channel, me)
  const title = peer ? `@ ${peer}` : `# ${channel}`

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages?.length, channel])
  useEffect(() => {
    setReplyTo(null)
    setError(null)
  }, [channel])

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
    }
  }

  return (
    <section className="qf-rite__stream" aria-label={title}>
      <div className="qf-rite__chead">
        <b>{title}</b>
        {!peer && <span className="qf-rite__muted"> · agents and you, in this channel</span>}
      </div>
      <div className="qf-rite__msgs" data-testid="rite-messages">
        {!messages && <Spinner size="xs" label="Loading" />}
        {messages && grouped.length === 0 && <div className="qf-rite__muted qf-rite__pad">No messages yet. Say something, or ask an agent to post here.</div>}
        {grouped.map((t) => (
          <div key={t.root.id} className="qf-rite__thread">
            <Message m={t.root} me={me} onReply={() => setReplyTo(t.root)} />
            {t.replies.length > 0 && (
              <div className="qf-rite__replies">
                {t.replies.map((r) => (
                  <Message key={r.id} m={r} me={me} onReply={() => setReplyTo(t.root)} />
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {error && <div className="qf-rite__error">{error}</div>}
      <div className="qf-rite__composer">
        {replyTo && (
          <div className="qf-rite__replying">
            Replying to <b>{replyTo.agent}</b>: {replyTo.body.slice(0, 80)}
            <button className="qf-rite__link" onClick={() => setReplyTo(null)}>
              cancel
            </button>
          </div>
        )}
        <div className="qf-rite__composer-row">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={2}
            placeholder={`Message ${title} as ${me}…  (@ to mention an agent, Enter to send)`}
            aria-label="Message"
            data-testid="rite-composer"
          />
          <Button variant="primary" size="sm" loading={sending} disabled={!text.trim()} onClick={() => void submit()}>
            Send
          </Button>
        </div>
      </div>
    </section>
  )
}

function Message({ m, me, onReply }: { m: RiteMessage; me: string; onReply: () => void }) {
  if (isSystem(m)) {
    return (
      <div className="qf-rite__sys" title={m.ts}>
        {m.meta?.type === 'claim' ? '🔒 ' : ''}
        {m.body}
      </div>
    )
  }
  const mine = m.agent === me
  return (
    <div className={`qf-rite__m${mentions(m, me) && !mine ? ' is-mention' : ''}`} data-id={m.id}>
      <span className={`qf-rite__avatar qf-rite__c${colorSlot(m.agent)}`}>{initials(m.agent)}</span>
      <div className="qf-rite__m-body">
        <div className="qf-rite__m-head">
          <b>{m.agent}</b>
          {mine && <span className="qf-rite__muted">you</span>}
          <span className="qf-rite__muted">{shortTime(m.ts)}</span>
          {m.labels?.map((l) => (
            <span key={l} className="qf-rite__label">
              {l}
            </span>
          ))}
          <button className="qf-rite__link qf-rite__reply" onClick={onReply}>
            Reply
          </button>
        </div>
        <div className="qf-rite__text">{m.body}</div>
      </div>
    </div>
  )
}
