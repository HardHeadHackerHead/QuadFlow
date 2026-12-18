import { useState } from 'react'
import { Button, Input } from '@quadflow/ui'
import { railway } from '../api'
import { ErrorLine, Ic, Loading, Section, useAction, useLoad } from './common'
import type { ServiceCtx } from './ServiceView'

export function Domains({ s }: { s: ServiceCtx }) {
  const { ctx, project, instance } = s
  const api = railway(ctx)
  const ids = { projectId: project.id, environmentId: instance.environmentId, serviceId: instance.serviceId }
  const { data, error, loading, reload } = useLoad(() => api.domains(ids.projectId, ids.environmentId, ids.serviceId), [instance.id])
  const act = useAction()
  const [custom, setCustom] = useState('')
  const [port, setPort] = useState('')

  const targetPort = port.trim() ? Number(port) : undefined
  const portOk = targetPort === undefined || (Number.isInteger(targetPort) && targetPort > 0 && targetPort < 65536)

  const del = async (kind: 'service' | 'custom', id: string, domain: string) => {
    if (!(await ctx.ui.confirm({ title: `Remove ${domain}?`, message: 'The service stops answering on this domain.', confirmLabel: 'Remove', danger: true }))) return
    if (await act.run(`del:${id}`, () => (kind === 'service' ? api.deleteServiceDomain(id) : api.deleteCustomDomain(id)))) await reload()
  }

  return (
    <div className="rw-stack">
      <ErrorLine error={act.error ?? error} onRetry={act.error ? undefined : () => void reload()} />
      {!data && loading && <Loading />}
      {data && (
        <>
          <Section
            title="Railway domains"
            actions={
              <Button size="sm" loading={act.busy === 'gen'} onClick={() => void act.run('gen', () => api.createServiceDomain({ ...ids, targetPort })).then((ok) => { if (ok) void reload() })}>
                Generate domain
              </Button>
            }
          >
            <ul className="rw-list">
              {data.serviceDomains.map((d) => (
                <li key={d.id} className="rw-item rw-static">
                  <span className="rw-item-main">
                    <button type="button" className="rw-link" onClick={() => void ctx.shell.openExternal(`https://${d.domain}`)}>
                      {d.domain}
                    </button>
                    {d.targetPort && <span className="rw-item-sub">→ port {d.targetPort}</span>}
                  </span>
                  <Button size="xs" variant="ghost" title="Remove" loading={act.busy === `del:${d.id}`} onClick={() => void del('service', d.id, d.domain)}>
                    <Ic name="trash" />
                  </Button>
                </li>
              ))}
              {data.serviceDomains.length === 0 && <li className="rw-muted rw-pad">None.</li>}
            </ul>
          </Section>

          <Section title="Custom domains">
            <ul className="rw-list">
              {data.customDomains.map((d) => (
                <li key={d.id} className="rw-item rw-static rw-col">
                  <div className="rw-row rw-between">
                    <span className="rw-item-main">
                      <button type="button" className="rw-link" onClick={() => void ctx.shell.openExternal(`https://${d.domain}`)}>
                        {d.domain}
                      </button>
                      <span className="rw-item-sub">
                        {d.status?.verified ? 'Verified' : 'Waiting for DNS'} · certificate {d.status?.certificateStatus?.toLowerCase().replace(/_/g, ' ') ?? 'unknown'}
                        {d.targetPort ? ` · port ${d.targetPort}` : ''}
                      </span>
                    </span>
                    <Button size="xs" variant="ghost" title="Remove" loading={act.busy === `del:${d.id}`} onClick={() => void del('custom', d.id, d.domain)}>
                      <Ic name="trash" />
                    </Button>
                  </div>
                  {d.status?.certificateErrorMessage && <div className="rw-text-error">{d.status.certificateErrorMessage}</div>}
                  {d.status && d.status.dnsRecords.length > 0 && (
                    <table className="rw-table rw-dns">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Name</th>
                          <th>Value</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.status.dnsRecords.map((r) => (
                          <tr key={`${r.fqdn}-${r.recordType}`}>
                            <td>{r.recordType.replace('DNS_RECORD_TYPE_', '')}</td>
                            <td>
                              <code>{r.fqdn}</code>
                            </td>
                            <td>
                              <button type="button" className="rw-reveal" title="Copy" onClick={() => void ctx.clipboard.writeText(r.requiredValue)}>
                                <code>{r.requiredValue}</code>
                              </button>
                            </td>
                            <td className={/VALID|PROPAGATED/.test(r.status) ? 'rw-text-success' : 'rw-text-warning'}>{r.status.replace('DNS_RECORD_STATUS_', '').toLowerCase().replace(/_/g, ' ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </li>
              ))}
              {data.customDomains.length === 0 && <li className="rw-muted rw-pad">None.</li>}
            </ul>
            <form
              className="rw-row rw-grow"
              onSubmit={(e) => {
                e.preventDefault()
                const domain = custom.trim().toLowerCase()
                if (!domain || !portOk) return
                void act.run('add', () => api.createCustomDomain({ ...ids, domain, targetPort })).then((ok) => {
                  if (ok) {
                    setCustom('')
                    void reload()
                  }
                })
              }}
            >
              <Input size="sm" placeholder="app.example.com" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom domain" />
              <Input size="sm" className="rw-port" placeholder="Port" value={port} invalid={!portOk} onChange={(e) => setPort(e.target.value)} aria-label="Target port (optional)" />
              <Button size="sm" type="submit" loading={act.busy === 'add'} disabled={!custom.trim() || !portOk}>
                Add
              </Button>
            </form>
            <p className="rw-muted">After adding, create the DNS records shown above at your DNS provider.</p>
          </Section>
        </>
      )}
    </div>
  )
}
