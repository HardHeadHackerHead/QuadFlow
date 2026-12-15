import { useEffect, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { SessionFollower, type FollowState } from './session'

/** Follow one session transcript for the life of the component (see `session.ts`). */
export function useFollower(ctx: PluginContext, providerId: string, sessionId: string, cwd: string) {
  const [state, setState] = useState<FollowState | null>(null)
  const [follower, setFollower] = useState<SessionFollower | null>(null)
  useEffect(() => {
    setState(null)
    const f = new SessionFollower(ctx, { providerId, sessionId, cwd }, (s) => setState({ ...s }))
    setFollower(f)
    return () => f.stop()
  }, [ctx, providerId, sessionId, cwd])
  return { state, follower }
}
