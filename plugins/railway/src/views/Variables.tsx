import { useMemo, useState } from 'react'
import { Button, Input, Modal, SearchInput, Textarea } from '@quadflow/ui'
import { railway } from '../api'
import { maskValue, parseDotenv } from '../model'
import { pollNow } from '../monitor'
import { ErrorLine, Ic, Loading, useAction, useLoad } from './common'
import type { ServiceCtx } from './ServiceView'

/** Railway sets these itself; they cannot be changed. */
const isRailwayVar = (k: string) => k.startsWith('RAILWAY_')

export function Variables({ s }: { s: ServiceCtx }) {
  const { ctx, project, instance } = s
  const api = railway(ctx)
  const ids = { projectId: project.id, environmentId: instance.environmentId, serviceId: instance.serviceId }
  const { data, error, loading, reload } = useLoad(() => api.variables(ids.projectId, ids.environmentId, ids.serviceId), [instance.id])
  const act = useAction()
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [revealAll, setRevealAll] = useState(false)
  const [q, setQ] = useState('')
  const [deploy, setDeploy] = useState(true)
  const [editing, setEditing] = useState<{ name: string; value: string; isNew: boolean } | null>(null)
  const [bulk, setBulk] = useState<string | null>(null)

  const vars = useMemo(
    () =>
      Object.entries(data ?? {})
        .filter(([k]) => !q || k.toLowerCase().includes(q.toLowerCase()))
        .sort(([a], [b]) => Number(isRailwayVar(a)) - Number(isRailwayVar(b)) || a.localeCompare(b)),
    [data, q],
  )

  const done = async () => {
    await reload()
    if (deploy) pollNow()
  }

  const save = async (name: string, value: string) => {
    if (await act.run(`save:${name}`, () => api.upsertVariable({ ...ids, name, value, skipDeploys: !deploy }))) {
      setEditing(null)
      await done()
    }
  }

  const remove = async (name: string) => {
    if (!(await ctx.ui.confirm({ title: `Delete ${name}?`, message: deploy ? 'The service is redeployed without it.' : 'It takes effect on the next deploy.', confirmLabel: 'Delete', danger: true }))) return
    if (await act.run(`del:${name}`, () => api.deleteVariable({ ...ids, name }))) await done()
  }

  const importEnv = async (text: string) => {
    const entries = Object.entries(parseDotenv(text))
    if (!entries.length) {
      act.setError('No KEY=value lines found.')
      return
    }
    const ok = await act.run('bulk', async () => {
      // One redeploy at the end, not one per variable.
      for (let i = 0; i < entries.length; i++) {
        const [name, value] = entries[i]
        await api.upsertVariable({ ...ids, name, value, skipDeploys: !deploy || i < entries.length - 1 })
      }
    })
    if (ok) {
      setBulk(null)
      ctx.notifications.toast({ kind: 'success', title: `${entries.length} variable${entries.length === 1 ? '' : 's'} saved` })
      await done()
    }
  }

  const toggle = (k: string) =>
    setRevealed((old) => {
      const n = new Set(old)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })

  return (
    <div className="rw-stack">
      <div className="rw-row rw-wrap">
        <SearchInput size="sm" value={q} onChange={setQ} placeholder="Filter variables" aria-label="Filter variables" />
        <Button size="sm" variant="primary" onClick={() => setEditing({ name: '', value: '', isNew: true })}>
          New variable
        </Button>
        <Button size="sm" onClick={() => setBulk('')}>
          Paste .env
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setRevealAll((v) => !v)}>
          <Ic name="eye" /> {revealAll ? 'Hide values' : 'Show values'}
        </Button>
        <label className="rw-check" title="Off: changes wait for the next deploy">
          <input type="checkbox" checked={deploy} onChange={(e) => setDeploy(e.target.checked)} /> Redeploy on change
        </label>
        {loading && <Loading label="" />}
      </div>
      <ErrorLine error={act.error ?? error} onRetry={act.error ? undefined : () => void reload()} />
      <table className="rw-table">
        <tbody>
          {vars.map(([k, v]) => {
            const show = revealAll || revealed.has(k)
            const locked = isRailwayVar(k)
            return (
              <tr key={k} className={locked ? 'rw-locked' : undefined}>
                <td className="rw-var-name">
                  <code>{k}</code>
                </td>
                <td className="rw-var-value">
                  <button type="button" className="rw-reveal" onClick={() => toggle(k)} title={show ? 'Hide' : 'Show'}>
                    <code>{show ? v : maskValue(v)}</code>
                  </button>
                </td>
                <td className="rw-var-actions">
                  <Button
                    size="xs"
                    variant="ghost"
                    title="Copy value"
                    onClick={() => void ctx.clipboard.writeText(v).then(() => ctx.notifications.toast({ kind: 'success', title: `${k} copied` }))}
                  >
                    <Ic name="copy" />
                  </Button>
                  {!locked && (
                    <>
                      <Button size="xs" variant="ghost" title="Edit" onClick={() => setEditing({ name: k, value: v, isNew: false })}>
                        <Ic name="edit" />
                      </Button>
                      <Button size="xs" variant="ghost" title="Delete" loading={act.busy === `del:${k}`} onClick={() => void remove(k)}>
                        <Ic name="trash" />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            )
          })}
          {!loading && vars.length === 0 && (
            <tr>
              <td className="rw-muted">{q ? 'No match.' : 'No variables yet.'}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="rw-muted">
        Values are shown as written, so references like <code>{'${{ Postgres.DATABASE_URL }}'}</code> stay references.
      </p>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.isNew ? 'New variable' : `Edit ${editing?.name ?? ''}`}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={!!editing && act.busy === `save:${editing.name}`}
              disabled={!editing?.name.trim()}
              onClick={() => editing && void save(editing.name.trim(), editing.value)}
            >
              Save{deploy ? ' and redeploy' : ''}
            </Button>
          </>
        }
      >
        {editing && (
          <div className="rw-stack">
            <Input
              placeholder="NAME"
              value={editing.name}
              disabled={!editing.isNew}
              onChange={(e) => setEditing({ ...editing, name: e.target.value.replace(/\s/g, '_') })}
              aria-label="Variable name"
            />
            <Textarea rows={4} placeholder="value" value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} aria-label="Variable value" />
          </div>
        )}
      </Modal>

      <Modal
        open={bulk !== null}
        onClose={() => setBulk(null)}
        title="Paste .env"
        description="KEY=value lines. Existing variables with the same name are replaced; others are kept."
        footer={
          <>
            <Button onClick={() => setBulk(null)}>Cancel</Button>
            <Button variant="primary" loading={act.busy === 'bulk'} disabled={!bulk?.trim()} onClick={() => bulk && void importEnv(bulk)}>
              Save{deploy ? ' and redeploy' : ''}
            </Button>
          </>
        }
      >
        <Textarea rows={10} value={bulk ?? ''} onChange={(e) => setBulk(e.target.value)} placeholder={'API_URL=https://…\nDEBUG=false'} aria-label=".env contents" />
      </Modal>
    </div>
  )
}
