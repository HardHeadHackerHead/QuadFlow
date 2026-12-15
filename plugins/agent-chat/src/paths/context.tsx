/**
 * Where paths in messages resolve (the session's directory, the project, the home folder) and the
 * plugin context to read / open them. Provided by the chat view; without it paths stay text.
 */
import { createContext, useContext, useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { homeFrom } from '../interaction/paths'
import type { PathEnv } from './detect'

export interface PathContextValue {
  ctx: PluginContext
  env: PathEnv
}

export const PathContext = createContext<PathContextValue | null>(null)

export const usePaths = () => useContext(PathContext)

const homeCache = new Map<string, string>()

/**
 * The path environment of a session: `home` is derived from its transcript file (the plugin API
 * has no home-folder call), or given (`knownHome`, the session browser finds it another way).
 */
export function usePathEnv(ctx: PluginContext, cwd: string, session: { providerId: string; sessionId: string } | null, knownHome?: string | null): PathContextValue {
  const key = session ? `${session.providerId}:${session.sessionId}` : ''
  const [home, setHome] = useState<string | null>(() => knownHome ?? homeCache.get('home') ?? null)
  useEffect(() => {
    if (knownHome) {
      setHome(knownHome)
      return
    }
    if (!session || homeCache.has('home')) return
    let live = true
    void ctx.agents
      .sessionFile({ providerId: session.providerId, sessionId: session.sessionId, cwd })
      .then((f) => {
        const h = f ? homeFrom(f.path, f.homePath) : null
        if (h) homeCache.set('home', h)
        if (live && h) setHome(h)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, cwd, key, knownHome])
  const projectRoot = ctx.project.current()?.root ?? null
  const [value, setValue] = useState<PathContextValue>({ ctx, env: { cwd, projectRoot, home } })
  useEffect(() => {
    setValue((v) => (v.ctx === ctx && v.env.cwd === cwd && v.env.projectRoot === projectRoot && v.env.home === home ? v : { ctx, env: { cwd, projectRoot, home } }))
  }, [ctx, cwd, projectRoot, home])
  return value
}

/** Remember a home folder found elsewhere (the session browser). */
export function rememberHome(home: string) {
  homeCache.set('home', home)
}
