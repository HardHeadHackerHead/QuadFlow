/**
 * Play a key sequence (`keys.ts`) into the agent's terminal: one write per key with a short gap,
 * waiting for the screen where a step asks for it. Pure apart from the target and timers
 * (unit-tested with a fake target).
 */
import type { Step } from './keys.ts'

export interface KeyTarget {
  write(data: string): Promise<void>
  /** The terminal screen now (text lines). */
  screen(): string[]
  /** Send a normal message into the agent's prompt (typed / pasted, then Enter). */
  message(text: string): Promise<void>
}

export interface RunOptions {
  /** Pause after every key / text write (ms). */
  gapMs?: number
  /** How often `until` / `if` look at the screen (ms). */
  pollMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export type RunResult = { ok: true } | { ok: false; error: string }

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function runSteps(target: KeyTarget, steps: readonly Step[], o: RunOptions = {}): Promise<RunResult> {
  const gap = o.gapMs ?? 70
  const poll = o.pollMs ?? 80
  const sleep = o.sleep ?? realSleep
  const now = o.now ?? Date.now

  const waitFor = async (test: (s: string[]) => boolean, timeoutMs: number): Promise<boolean> => {
    const end = now() + timeoutMs
    for (;;) {
      let pass = false
      try {
        pass = test(target.screen())
      } catch {
        pass = false
      }
      if (pass) return true
      if (now() >= end) return false
      await sleep(poll)
    }
  }

  const run = async (list: readonly Step[]): Promise<RunResult> => {
    for (const s of list) {
      switch (s.t) {
        case 'key':
        case 'text':
          if (s.data === '') break
          await target.write(s.data)
          await sleep(gap)
          break
        case 'pause':
          await sleep(s.ms)
          break
        case 'message':
          if (s.text.trim()) await target.message(s.text)
          break
        case 'until':
          if (!(await waitFor(s.test, s.timeoutMs)) && s.required) return { ok: false, error: `The terminal did not show ${s.label}.` }
          break
        case 'screen': {
          let built: Step[] = []
          try {
            built = s.build(target.screen())
          } catch {
            built = []
          }
          const r = await run(built)
          if (!r.ok) return r
          break
        }
        case 'if':
          if (await waitFor(s.test, s.timeoutMs)) {
            const r = await run(s.then)
            if (!r.ok) return r
          }
          break
      }
    }
    return { ok: true }
  }

  try {
    return await run(steps)
  } catch (e) {
    return { ok: false, error: `Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}` }
  }
}
