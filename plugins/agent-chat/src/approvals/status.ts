/** Claude Code's process status (see `processStatus.ts`). Pure (unit-tested). */

export interface ProcStatus {
  status: string | null
  waitingFor: string | null
  /** `statusUpdatedAt` (epoch ms). */
  at: number | null
}

export function parseProcStatus(text: string): ProcStatus | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof o !== 'object' || o === null) return null
  const r = o as Record<string, unknown>
  return {
    status: typeof r.status === 'string' ? r.status : null,
    waitingFor: typeof r.waitingFor === 'string' ? r.waitingFor : null,
    at: typeof r.statusUpdatedAt === 'number' ? r.statusUpdatedAt : null,
  }
}

/** The process says it waits for the user (any dialog). */
export const isWaiting = (s: ProcStatus | null | undefined) => s?.status === 'waiting'
