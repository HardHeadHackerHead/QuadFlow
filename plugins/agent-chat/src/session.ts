/**
 * Follow one agent session transcript (plugin API 1.5): show its tail first, then read only the
 * lines the agent appends (`fs.watch` + `fs.readRange` from the last offset), and page older
 * history in on demand. Never reads the whole file (transcripts grow to hundreds of MB).
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { applyChunk, emptyTranscript, prependChunk, type Transcript } from './parse'

/** Bytes of history shown first, and per "load earlier" page. */
export const PAGE_BYTES = 1536 * 1024
/** Bytes read per live update (more is read in a loop). */
const LIVE_BYTES = 4 * 1024 * 1024
/** Re-check even without a watch event (missed events, network drives). */
const POLL_MS = 3000
/** Wait for a session file that does not exist yet. */
const WAIT_MS = 2000

export type SessionStatus =
  | { kind: 'resolving' }
  | { kind: 'waiting' } // the agent has not written its transcript yet
  | { kind: 'live' }
  | { kind: 'error'; message: string }

export interface FollowState {
  transcript: Transcript
  status: SessionStatus
  /** Older history exists before the first item. */
  hasEarlier: boolean
}

export interface SessionRef {
  providerId: string
  sessionId: string
  cwd: string
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length

export class SessionFollower {
  private path: string | null = null
  private earliest = 0
  private next = 0
  private t: Transcript = emptyTranscript()
  private status: SessionStatus = { kind: 'resolving' }
  private stopped = false
  private pumping = false
  private again = false
  private timers: ReturnType<typeof setTimeout>[] = []
  private interval: ReturnType<typeof setInterval> | null = null
  private unwatch: (() => void) | null = null

  constructor(
    private ctx: PluginContext,
    private ref: SessionRef,
    private onChange: (s: FollowState) => void,
  ) {
    void this.resolve()
  }

  stop() {
    this.stopped = true
    this.timers.forEach(clearTimeout)
    if (this.interval) clearInterval(this.interval)
    this.unwatch?.()
  }

  private emit() {
    if (this.stopped) return
    this.onChange({ transcript: this.t, status: this.status, hasEarlier: this.path !== null && this.earliest > 0 })
  }

  private fail(e: unknown) {
    this.status = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
    this.emit()
  }

  private async resolve() {
    try {
      const f = await this.ctx.agents.sessionFile(this.ref)
      if (this.stopped) return
      if (!f) {
        this.status = { kind: 'waiting' }
        this.emit()
        this.timers.push(setTimeout(() => void this.resolve(), WAIT_MS))
        return
      }
      if (!f.homePath) throw new Error(`The session file is outside your home folder (${f.path}); Agent Chat can only read it there.`)
      this.path = f.homePath
      await this.start()
    } catch (e) {
      this.fail(e)
    }
  }

  private async start() {
    const path = this.path!
    const r = await this.ctx.fs.tail(path, 'home', { maxBytes: PAGE_BYTES, lines: true })
    if (this.stopped) return
    this.t = emptyTranscript()
    applyChunk(this.t, r.text)
    this.earliest = r.offset
    this.next = r.nextOffset
    this.status = { kind: 'live' }
    this.emit()
    if (!this.unwatch) {
      try {
        this.unwatch = this.ctx.fs.watch(path, 'home', () => void this.pump())
      } catch {
        // Polling below still keeps the view current.
      }
      this.interval = setInterval(() => void this.pump(), POLL_MS)
    }
    // Lines written between the tail and the watch.
    void this.pump()
  }

  /** Read everything appended since `next`. Coalesces concurrent triggers. */
  private async pump() {
    if (this.stopped || !this.path) return
    if (this.pumping) {
      this.again = true
      return
    }
    this.pumping = true
    try {
      do {
        this.again = false
        for (;;) {
          const r = await this.ctx.fs.readRange(this.path, 'home', { offset: this.next, maxBytes: LIVE_BYTES, lines: true })
          if (this.stopped) return
          if (r.truncated) {
            // Rewritten from scratch: start over from its tail.
            await this.start()
            return
          }
          this.next = r.nextOffset
          if (r.text && applyChunk(this.t, r.text)) this.emit()
          if (r.eof || !r.text) break
        }
      } while (this.again)
    } catch (e) {
      this.fail(e)
    } finally {
      this.pumping = false
    }
  }

  /** Prepend about one page of older history. Resolves false when there is none. */
  async loadEarlier(): Promise<boolean> {
    if (!this.path || this.earliest === 0) return false
    const end = this.earliest
    let window = PAGE_BYTES
    for (;;) {
      const start = Math.max(0, end - window)
      // `[start, end)` ends at a line start, so it is cut at its last newline = `end`.
      const r = await this.ctx.fs.readRange(this.path, 'home', { offset: start, maxBytes: end - start, lines: true })
      if (this.stopped) return false
      let text = r.text
      if (start > 0) {
        const nl = text.indexOf('\n')
        if (nl < 0 || nl === text.length - 1) {
          // The whole window is (part of) one line: widen it.
          window *= 2
          continue
        }
        text = text.slice(nl + 1) // drop the partial first line
      }
      this.earliest = start === 0 ? 0 : end - utf8Len(text)
      this.t = prependChunk(this.t, text)
      this.emit()
      return true
    }
    return false
  }
}
