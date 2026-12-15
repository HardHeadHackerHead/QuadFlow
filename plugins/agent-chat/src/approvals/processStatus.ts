/**
 * Claude Code's own "waiting for you" signal: the process registry file
 * `~/.claude/sessions/<pid>.json` carries `status` (`busy` | `idle` | `waiting`), `waitingFor`
 * (why it waits: "input needed", "dialog open", … — Claude
 * Code's internal wording, may change) and `statusUpdatedAt`. Read-only, through `fs` home scope.
 *
 * Used as a second signal next to the screen: a dialog detected on screen is believed even when
 * the transcript lags behind, and a question card only sends keys once the screen OR this file
 * says a dialog is open. Missing / unreadable files just mean "no signal".
 */
import { useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { configDirOf, parseProcessEntry } from '../providers/claudeProcess'
import { parseProcStatus, type ProcStatus } from './status'

export { isWaiting, parseProcStatus, type ProcStatus } from './status'

const ENTRY_FILE = /^\d+\.json$/

/**
 * Follow the process status of the Claude Code session `sessionId` while `active`. Polls the
 * registry entry every `pollMs`; null while unknown.
 */
export function useProcessStatus(ctx: PluginContext, sessionId: string | null, active: boolean, pollMs = 1000): ProcStatus | null {
  const [status, setStatus] = useState<ProcStatus | null>(null)
  useEffect(() => {
    if (!active || !sessionId) {
      setStatus(null)
      return
    }
    const dir = `${configDirOf(null)}/sessions`
    let file: string | null = null
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = async () => {
      try {
        if (!file) {
          const entries = await ctx.fs.list(dir, 'home').catch(() => [])
          const files = entries.filter((e) => e.kind === 'file' && ENTRY_FILE.test(e.name)).sort((a, b) => b.modifiedAt - a.modifiedAt)
          for (const e of files) {
            if (stopped) return
            const text = await ctx.fs.readText(`${dir}/${e.name}`, 'home').catch(() => '')
            if (parseProcessEntry(text)?.sessionId === sessionId) {
              file = `${dir}/${e.name}`
              const s = parseProcStatus(text)
              if (!stopped && s) setStatus(s)
              break
            }
          }
        } else {
          const text = await ctx.fs.readText(file, 'home').catch(() => null)
          const entry = text === null ? null : parseProcessEntry(text)
          if (text === null || (entry && entry.sessionId !== sessionId)) {
            file = null // the process ended or moved to another session
            if (!stopped) setStatus(null)
          } else {
            const s = parseProcStatus(text)
            if (!stopped && s) setStatus((cur) => (cur && cur.status === s.status && cur.waitingFor === s.waitingFor && cur.at === s.at ? cur : s))
          }
        }
      } catch {
        // next tick
      } finally {
        if (!stopped) timer = setTimeout(() => void tick(), file ? pollMs : pollMs * 3)
      }
    }
    void tick()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [ctx, sessionId, active, pollMs])
  return status
}

export interface TerminalAgent {
  providerId: string
  sessionId: string | null
}

/** Which agent (provider, current session) runs in the terminal; null until known. */
export function useTerminalAgent(ctx: PluginContext, terminalId: string): TerminalAgent | null {
  const [agent, setAgent] = useState<TerminalAgent | null>(null)
  useEffect(() => {
    let stopped = false
    ctx.terminals
      .list()
      .then((list) => {
        const t = list.find((x) => x.id === terminalId)
        if (!stopped && t?.agent) setAgent({ providerId: t.agent.providerId, sessionId: t.agent.sessionId ?? null })
      })
      .catch(() => {})
    return () => {
      stopped = true
    }
  }, [ctx, terminalId])
  return agent
}
