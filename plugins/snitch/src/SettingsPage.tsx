/**
 * Settings → Snitch: what Snitch is and where its skills come from, the pinned commit (with an
 * update check and a way back to the commit this plugin version pins), and the update-check
 * switch. The group switches live in the tile (they are per project).
 */
import { useEffect, useState } from 'react'
import type { SettingsPageProps } from '@quadflow/plugin-api'
import { Button, Switch } from '@quadflow/ui'
import { applyUpdate, checkForUpdate, errorText, lastCheck, snitchSource } from './actions'
import { Credit, openUrl } from './Credit'
import { REF_SETTING, SNITCH_URL, shortSha, updateOffer, type UpdateCheck } from './model'
import { SnitchLogo } from './SnitchLogo'
import { useSnitchState, useSnitchStore } from './useSnitch'

export default function SnitchSettingsPage({ ctx }: SettingsPageProps) {
  const { project, state, reload } = useSnitchState(ctx)
  const source = snitchSource(state)
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [checking, setChecking] = useState(ctx.settings.get<boolean>('checkForUpdates') !== false)

  useEffect(() => {
    void lastCheck(ctx).then(setCheck)
    return ctx.settings.onDidChange((key, value) => {
      if (key === 'checkForUpdates') setChecking(value !== false)
    })
  }, [ctx])

  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setMsg(null)
    try {
      await f()
    } catch (e) {
      setMsg(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const checkNow = () =>
    run(async () => {
      if (!source) return
      const c = await checkForUpdate(ctx, source, true)
      setCheck(c)
      if (c?.error) setMsg(`Update check failed: ${c.error}`)
      else if (!updateOffer(c, source.ref)) setMsg('Snitch is up to date.')
    })
  const moveTo = (sha: string) =>
    run(async () => {
      if (project) {
        const next = await applyUpdate(ctx, sha)
        useSnitchStore.getState().set({ state: next, root: project.root, error: null })
      } else {
        await ctx.settings.set(REF_SETTING, sha)
        await reload()
      }
      setMsg(`Pinned to ${shortSha(sha)}.`)
    })
  const offer = source ? updateOffer(check, source.ref) : null

  return (
    <div className="qf-snitch-settings" data-testid="snitch-settings">
      <div className="qf-snitch-settings__head">
        <SnitchLogo size={28} />
        <div>
          <h2 className="qf-snitch__title">Snitch</h2>
          <p className="qf-snitch__muted">
            Evidence-based Agent Skills for audits, writing, film and cloud hardening, by Snitch.{' '}
            <a
              href={SNITCH_URL}
              className="qf-snitch__link"
              onClick={(e) => {
                e.preventDefault()
                openUrl(ctx, SNITCH_URL)
              }}
            >
              snitchplugin.com
            </a>
          </p>
        </div>
      </div>
      <Credit ctx={ctx} source={source} />
      <p className="qf-snitch__muted">
        Turn skill groups on per project in the Snitch tile, or for all projects there. QuadFlow leaves out snitch-cloudflare's MCP server
        configuration (.mcp.json).
      </p>

      <h3 className="qf-snitch__h">Version</h3>
      {source ? (
        <div className="qf-snitch-settings__rows">
          <div>
            Pinned commit: <code>{shortSha(source.ref)}</code>
            {source.ref !== source.defaultRef && (
              <>
                {' '}
                (this plugin version pins <code>{shortSha(source.defaultRef)}</code>)
              </>
            )}
            {!source.cached && ' (not downloaded yet)'}
          </div>
          <div className="qf-snitch-settings__actions">
            <Button size="sm" loading={busy} onClick={() => void checkNow()}>
              Check for updates
            </Button>
            {offer && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void moveTo(offer.sha)}>
                Update to {shortSha(offer.sha)}
              </Button>
            )}
            {source.ref !== source.defaultRef && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void moveTo(source.defaultRef)}>
                Use the plugin's pin
              </Button>
            )}
          </div>
          {check && <div className="qf-snitch__muted">Last checked {new Date(check.checkedAt).toLocaleString()}.</div>}
          {msg && <div className="qf-snitch__muted" role="status">{msg}</div>}
        </div>
      ) : (
        <p className="qf-snitch__muted">The Snitch skill source is not available (is the plugin enabled?).</p>
      )}
      <Switch
        checked={checking}
        onChange={(on) => void ctx.settings.set('checkForUpdates', on).catch((e) => ctx.log.warn('settings.set:', e))}
        label="Check for Snitch updates"
        description="When the Snitch tile opens, at most once a day, ask GitHub whether Snitch has a newer commit."
      />
    </div>
  )
}
