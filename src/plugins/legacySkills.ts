/**
 * One-time cleanup of skills older QuadFlow versions copied into projects (agent-providers.md
 * §7.3). Those copies are not in QuadFlow's record, so the skills sync never touches them. On
 * project open, when the core finds such copies (names of QuadFlow skills, not recorded, not
 * tracked by git), the shell offers once to remove them. Removing or keeping both count as the
 * answer (the core then never asks again for the project); a toast that times out asks again on
 * the next open.
 */
import { toast } from '@quadflow/ui'
import { commands } from '../generated/bindings'
import { call } from '../lib/core'
import { ensureToaster, hostConfirm } from './hostApi/hostLayer'

export async function offerLegacySkillCleanup(projectRoot: string): Promise<void> {
  let found
  try {
    found = await call(commands.agentsSkillsLegacy(projectRoot))
  } catch (e) {
    console.warn('[agents] could not check for old QuadFlow skills:', e)
    return
  }
  const n = found.reduce((sum, d) => sum + d.names.length, 0)
  if (n === 0) return
  const listed = found.map((d) => `${d.dir}: ${d.names.join(', ')}`).join('; ')
  ensureToaster()
  toast({
    message: `${n} skill${n === 1 ? '' : 's'} in this project came from an older QuadFlow and aren't managed. Remove them?`,
    duration: 20_000,
    action: {
      label: 'Review',
      onClick: () => {
        void hostConfirm({
          title: 'Remove old QuadFlow skills?',
          message:
            `From an older QuadFlow, in ${listed}. ` +
            'Each QuadFlow feature now adds its skills while its context module is on (Settings → Context ' +
            'Modules) and removes them when it is turned off. Removing these copies puts the skills of the ' +
            'features that are on back in their current version. QuadFlow will not ask again for this project.',
          confirmLabel: `Remove ${n}`,
          cancelLabel: 'Keep them',
          danger: true,
        }).then(async (remove) => {
          try {
            const removed = await call(commands.agentsSkillsLegacyResolve(projectRoot, remove))
            if (remove) toast({ kind: 'success', message: `Removed ${removed.length} old QuadFlow skill${removed.length === 1 ? '' : 's'}` })
          } catch (e) {
            toast({ kind: 'error', message: `Could not remove the skills: ${e instanceof Error ? e.message : String(e)}` })
          }
        })
      },
    },
  })
}
