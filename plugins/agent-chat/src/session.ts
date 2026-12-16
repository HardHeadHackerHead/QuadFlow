/**
 * Follow one agent session transcript (plugin API 1.5): show its tail first, then read only the
 * lines the agent appends (`fs.watch` + `fs.readRange` from the last offset), and page older
 * history in on demand. Never reads the whole file (transcripts grow to hundreds of MB).
 *
 * The transcript is parsed by the provider's parser (`providers/`). When the provider can tell
 * that the agent process moved to another session (Claude Code `/clear`, `/resume`), the
 * follower switches to that session's file and says so at the top of the chat.
 *
 * Subagent threads (Claude Code Agent / Task calls) are followed beside it (`threads`).
 */
import type { PluginContext } from '@quadflow/plugin-api'
import { applyChunk, emptyTranscript, prependChunk, rebuildIndex, type ChatItem, type Transcript } from './parse.ts'
import { chatProvider, type ChatProvider, type SessionRef, type SubagentSource, type SubagentThreadData } from './providers/index.ts'

export type { SessionRef } from './providers/index.ts'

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
  /** The session shown now: differs from the terminal's binding after `/clear` / `/resume`. */
  sessionId: string
  /** Subagent threads by the parent's tool call id. A changed thread is a new object. */
  threads: ReadonlyMap<string, SubagentThreadData>
  /** Bumped whenever `threads` changes. */
  threadsRev: number
}

/** A live read that has not answered after this long is given up (the next poll reads again). */
export const READ_TIMEOUT_MS = 15000

class ReadTimeout extends Error {}

/** `p`, or a {@link ReadTimeout} rejection after `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReadTimeout('read timed out')), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length

/** Id of the notice put first after following the agent into another session. */
export const SWITCH_NOTICE_ID = 'agent-chat:session-switch'

export class SessionFollower {
  private provider: ChatProvider
  private ref: SessionRef
  private path: string | null = null
  private earliest = 0
  private next = 0
  private t: Transcript = emptyTranscript()
  private status: SessionStatus = { kind: 'resolving' }
  private stopped = false
  private pumping = false
  private again = false
  /** Bumped on every switch: async work of an older session drops its result. */
  private epoch = 0
  private banner: ChatItem | null = null
  private timers: ReturnType<typeof setTimeout>[] = []
  private interval: ReturnType<typeof setInterval> | null = null
  private unwatch: (() => void) | null = null
  private onVisible: (() => void) | null = null
  private unwatchSwitches: (() => void) | null = null
  private subs: SubagentSource | null = null
  private threads: ReadonlyMap<string, SubagentThreadData> = new Map()
  private threadsRev = 0
  private subsAlive = 0

  private ctx: PluginContext
  private onChange: (s: FollowState) => void

  constructor(ctx: PluginContext, ref: SessionRef, onChange: (s: FollowState) => void) {
    this.ctx = ctx
    this.onChange = onChange
    const p = chatProvider(ref.providerId)
    if (!p) throw new Error(`Agent Chat cannot read ${ref.providerId} sessions`)
    this.provider = p
    this.ref = { ...ref }
    void this.resolve()
  }

  /** The session file being read (home-relative), once it is resolved. */
  get homePath(): string | null {
    return this.path
  }

  stop() {
    this.stopped = true
    this.release()
    this.unwatchSwitches?.()
    this.unwatchSwitches = null
    this.stopSubagents()
  }

  private stopSubagents() {
    this.subs?.stop()
    this.subs = null
    if (this.threads.size) {
      this.threads = new Map()
      this.threadsRev++
    }
  }

  private startSubagents(homePath: string) {
    if (this.subs || !this.provider.subagents) return
    const epoch = this.epoch
    const subs = this.provider.subagents(this.ctx, homePath, () => {
      if (this.stopped || epoch !== this.epoch || !subs || this.subs !== subs) return
      this.threads = subs.threads()
      this.threadsRev++
      this.emit()
    })
    this.subs = subs
    for (let i = 0; i < this.subsAlive; i++) subs?.keepAlive?.(true)
    this.syncSubagents()
  }

  /**
   * Keep re-reading the subagents while someone watches them closely (an open agent view), even
   * when none is running: a subagent you talk to resumes. Call with `false` once per `true`.
   */
  keepSubagentsAlive(on: boolean) {
    this.subsAlive = Math.max(0, this.subsAlive + (on ? 1 : -1))
    this.subs?.keepAlive?.(on)
  }

  /** Tell the subagents what the parent transcript learned, and look for new ones. */
  private syncSubagents() {
    const subs = this.subs
    if (!subs) return
    for (const it of this.t.items) if (it.kind === 'tool' && it.result?.agentId) subs.link(it.toolUseId, it.result.agentId)
    void subs.refresh()
  }

  /** Stop following the current file (watch, poll, retries). */
  private release() {
    this.timers.forEach(clearTimeout)
    this.timers = []
    if (this.interval) clearInterval(this.interval)
    this.interval = null
    this.unwatch?.()
    this.unwatch = null
    if (this.onVisible) {
      document.removeEventListener('visibilitychange', this.onVisible)
      window.removeEventListener('focus', this.onVisible)
      this.onVisible = null
    }
  }

  private emit() {
    if (this.stopped) return
    this.onChange({
      transcript: this.t,
      status: this.status,
      hasEarlier: this.path !== null && this.earliest > 0,
      sessionId: this.ref.sessionId,
      threads: this.threads,
      threadsRev: this.threadsRev,
    })
  }

  private fail(e: unknown) {
    this.status = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
    this.emit()
  }

  /** Watch for the agent process moving to another session (once, for the follower's life). */
  private watchSwitches(homePath: string | null) {
    if (this.unwatchSwitches || !this.provider.watchSessionSwitches) return
    this.unwatchSwitches = this.provider.watchSessionSwitches(this.ctx, this.ref, (id) => this.switchTo(id), { homePath })
  }

  /** Follow session `sessionId` of the same agent process from now on. */
  private switchTo(sessionId: string) {
    if (this.stopped || sessionId === this.ref.sessionId) return
    this.epoch++
    this.release()
    this.stopSubagents()
    this.ref = { ...this.ref, sessionId }
    this.path = null
    this.earliest = 0
    this.next = 0
    this.banner = {
      kind: 'notice',
      id: SWITCH_NOTICE_ID,
      at: new Date().toISOString(),
      tone: 'info',
      text: 'The agent continued in another session (/clear or /resume). Showing that session.',
    }
    this.t = this.fresh()
    this.status = { kind: 'resolving' }
    this.emit()
    void this.resolve()
  }

  /** An empty transcript, with the switch notice first when there was a switch. */
  private fresh(): Transcript {
    const t = emptyTranscript()
    if (this.banner) t.items.push(this.banner)
    return t
  }

  private async resolve() {
    const epoch = this.epoch
    try {
      const f = await this.ctx.agents.sessionFile(this.ref)
      if (this.stopped || epoch !== this.epoch) return
      if (!f) {
        this.status = { kind: 'waiting' }
        this.emit()
        this.watchSwitches(null)
        this.timers.push(setTimeout(() => void this.resolve(), WAIT_MS))
        return
      }
      this.watchSwitches(f.homePath)
      if (!f.homePath) throw new Error(`The session file is outside your home folder (${f.path}); Agent Chat can only read it there.`)
      this.path = f.homePath
      await this.start()
      if (!this.stopped && epoch === this.epoch) this.startSubagents(f.homePath)
    } catch (e) {
      if (epoch === this.epoch) this.fail(e)
    }
  }

  private async start() {
    const path = this.path!
    const epoch = this.epoch
    const r = await this.ctx.fs.tail(path, 'home', { maxBytes: PAGE_BYTES, lines: true })
    if (this.stopped || epoch !== this.epoch) return
    this.t = this.fresh()
    applyChunk(this.t, r.text, this.provider)
    this.earliest = r.offset
    this.next = r.nextOffset
    this.status = { kind: 'live' }
    this.emit()
    this.syncSubagents()
    if (!this.unwatch) {
      try {
        this.unwatch = this.ctx.fs.watch(path, 'home', () => void this.pump())
      } catch {
        // Polling below still keeps the view current.
      }
    }
    if (!this.interval) this.interval = setInterval(() => void this.pump(), POLL_MS)
    // A background window's timers are throttled (to once a minute): catch up the moment it is
    // shown again.
    if (!this.onVisible && typeof document !== 'undefined') {
      const onVisible = () => {
        if (document.visibilityState === 'visible') void this.pump()
      }
      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener('focus', onVisible)
      this.onVisible = onVisible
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
    const epoch = this.epoch
    try {
      do {
        this.again = false
        for (;;) {
          if (!this.path || epoch !== this.epoch) return
          const r = await withTimeout(this.ctx.fs.readRange(this.path, 'home', { offset: this.next, maxBytes: LIVE_BYTES, lines: true }), READ_TIMEOUT_MS)
          if (this.stopped || epoch !== this.epoch) return
          if (r.truncated) {
            // Rewritten from scratch: start over from its tail.
            await this.start()
            return
          }
          this.next = r.nextOffset
          // Reading again after a failed read: the error is over.
          const recovered = this.status.kind === 'error'
          if (recovered) this.status = { kind: 'live' }
          if ((r.text && applyChunk(this.t, r.text, this.provider)) || recovered) {
            this.emit()
            this.syncSubagents()
          }
          if (r.eof || !r.text) break
        }
      } while (this.again)
    } catch (e) {
      // A read that never answered (the window was in the background): the next poll reads again.
      if (e instanceof ReadTimeout) return
      if (epoch === this.epoch) this.fail(e)
    } finally {
      this.pumping = false
      // A switch while reading: catch up on the new file.
      if (epoch !== this.epoch && !this.stopped) void this.pump()
    }
  }

  /** Prepend about one page of older history. Resolves false when there is none. */
  async loadEarlier(): Promise<boolean> {
    if (!this.path || this.earliest === 0) return false
    const path = this.path
    const epoch = this.epoch
    const end = this.earliest
    let window = PAGE_BYTES
    for (;;) {
      const start = Math.max(0, end - window)
      // `[start, end)` ends at a line start, so it is cut at its last newline = `end`.
      const r = await this.ctx.fs.readRange(path, 'home', { offset: start, maxBytes: end - start, lines: true })
      if (this.stopped || epoch !== this.epoch) return false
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
      this.t = prependChunk(this.t, text, this.provider)
      // Keep the switch notice first.
      if (this.banner) {
        const i = this.t.items.findIndex((it) => it.id === SWITCH_NOTICE_ID)
        if (i > 0) {
          const [b] = this.t.items.splice(i, 1)
          this.t.items.unshift(b)
          rebuildIndex(this.t)
        }
      }
      this.emit()
      this.syncSubagents()
      return true
    }
  }
}
