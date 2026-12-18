import { useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { Button, Input } from '@quadflow/ui'
import { errorText } from '../api'
import { pollNow } from '../monitor'
import { saveToken, setLink, useRailway } from '../store'
import { ErrorLine, Section } from './common'

const TOKENS_URL = 'https://railway.com/account/tokens'

export function TokenSetup({ ctx, invalid }: { ctx: PluginContext; invalid?: boolean }) {
  const [token, setToken] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(invalid ? 'Railway rejected the saved token. Paste a new one.' : null)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await saveToken(ctx, token, workspaceId)
      setToken('')
      pollNow()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rw-setup">
      <h2>Connect Railway</h2>
      <p className="rw-muted">
        Paste an <strong>account token</strong> (or a workspace token) from your Railway account settings. It is stored in your
        system keychain and only sent to Railway's API.
      </p>
      <ol className="rw-steps">
        <li>
          Open{' '}
          <button type="button" className="rw-link" onClick={() => void ctx.shell.openExternal(TOKENS_URL)}>
            railway.com/account/tokens
          </button>
        </li>
        <li>
          Create a token with <strong>Workspace: No workspace</strong>. That is an account token: it sees every workspace you are in.
        </li>
        <li>Paste it here.</li>
      </ol>
      <form
        className="rw-row rw-grow"
        onSubmit={(e) => {
          e.preventDefault()
          if (token.trim()) void save()
        }}
      >
        <Input type="password" autoComplete="off" placeholder="Railway token" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Railway token" />
        <Input
          className="rw-ws-input"
          autoComplete="off"
          placeholder="Workspace ID (workspace tokens only)"
          value={workspaceId}
          onChange={(e) => setWorkspaceId(e.target.value)}
          aria-label="Workspace ID, only for a workspace token"
        />
        <Button type="submit" variant="primary" loading={busy} disabled={!token.trim()}>
          Connect
        </Button>
      </form>
      <ErrorLine error={error} />
    </div>
  )
}

export function Account({ ctx, onDone }: { ctx: PluginContext; onDone: () => void }) {
  const listing = useRailway((s) => s.listing)
  const me = listing?.me
  const link = useRailway((s) => s.link)
  const rate = useRailway((s) => s.rate)
  const [replacing, setReplacing] = useState(false)

  if (replacing) return <TokenSetup ctx={ctx} />
  return (
    <div className="rw-page">
      <Section title="Account">
        <p>
          {me ? (
            <>
              Connected as <strong>{me.name || me.email}</strong> <span className="rw-muted">({me.email})</span>
            </>
          ) : (
            <>Connected with a workspace token{listing?.groups[0]?.workspace ? <> for <strong>{listing.groups[0].workspace.name}</strong></> : null}.</>
          )}
        </p>
        {me && me.workspaces.length > 0 && <p className="rw-muted">Workspaces: {me.workspaces.map((w) => w.name).join(', ')}</p>}
        <div className="rw-row">
          <Button onClick={() => setReplacing(true)}>Replace token</Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (await ctx.ui.confirm({ title: 'Disconnect Railway?', message: 'The token is removed from the keychain.', confirmLabel: 'Disconnect', danger: true })) {
                await saveToken(ctx, null)
              }
            }}
          >
            Disconnect
          </Button>
        </div>
      </Section>
      <Section title="This QuadFlow project">
        {link ? (
          <div className="rw-row">
            <span>
              Linked to <strong>{link.projectName}</strong>
            </span>
            <Button size="sm" onClick={() => void setLink(ctx, null)}>
              Unlink
            </Button>
          </div>
        ) : (
          <p className="rw-muted">Not linked. Open a Railway project and choose “Link to this project”.</p>
        )}
      </Section>
      <Section title="API budget">
        <p className="rw-muted">
          {rate
            ? `${rate.remaining} of ${rate.limit} requests left this hour${rate.resetAt ? ` (resets ${new Date(rate.resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}. Polling slows down by itself below 20 %.`
            : 'Shown after the next request.'}
        </p>
      </Section>
      <Section title="Watching">
        <p className="rw-muted">
          QuadFlow checks {ctx.settings.get('watch') === 'all' ? 'all your projects' : 'the linked project'} every{' '}
          {String(ctx.settings.get('pollSeconds') ?? 60)} s and tells you when a deploy fails. Change it in Settings → Plugins → Railway.
        </p>
      </Section>
      <Button variant="ghost" onClick={onDone}>
        ← Back to projects
      </Button>
    </div>
  )
}
