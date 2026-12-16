/**
 * Follow the terminal the chat belongs to: when it last printed (the "working" signal), whether it
 * exited, and the approval prompt on its screen. One watcher per terminal, shared by the status bar
 * and the composer (ref-counted). Needs `terminal:io` (the agent's terminal is not the plugin's
 * own); without it the watcher reports `hasSignal: false` and the chat falls back to the
 * transcript alone.
 */
import { useEffect, useState } from 'react'
import type { Disposable, PluginContext } from '@quadflow/plugin-api'
import { detectPermissionPrompt, type PermissionPrompt } from './prompt.ts'
import { inferCols, renderScreen } from './screen.ts'
import { PASTE_START, SUBMIT_DELAY_MS } from './input.ts'
import { inputDraft } from './draft.ts'
import { clearInputKeys } from '../composer/keys.ts'

/** Raw output kept for the screen model. */
const KEEP_BYTES = 96 * 1024
/** Screen re-scan: wait for output to settle, but at most this long between scans. */
const SCAN_DEBOUNCE_MS = 120
const SCAN_MAX_WAIT_MS = 400
/** After choosing an option, hide the card this long (the TUI redraws without it). */
const DISMISS_MS = 1500

export interface TerminalWatchState {
  /** Output is being followed (`terminal:io` granted and the terminal exists). */
  hasSignal: boolean
  lastOutputAt: number | null
  exited: boolean
  prompt: PermissionPrompt | null
  /** Why the terminal cannot be followed / written, if it cannot. */
  error: string | null
}

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e))

/** What {@link TerminalWatch.send} did besides sending. */
export interface SendResult {
  /** Text the user had left in the CLI's input box, cleared first (`clearDraft`). */
  clearedDraft: string | null
}

export class TerminalWatch {
  state: TerminalWatchState = { hasSignal: false, lastOutputAt: null, exited: false, prompt: null, error: null }
  private buf = ''
  private listeners = new Set<(s: TerminalWatchState) => void>()
  private subs: Disposable[] = []
  private scanTimer: ReturnType<typeof setTimeout> | null = null
  private firstPending = 0
  private dismissed: { signature: string; until: number } | null = null
  private stopped = false
  private notifiedOutputAt = 0
  private screenCache: { buf: string; lines: string[] } | null = null
  private markedCache: { buf: string; lines: string[] } | null = null

  private ctx: PluginContext
  readonly terminalId: string

  constructor(ctx: PluginContext, terminalId: string) {
    this.ctx = ctx
    this.terminalId = terminalId
    void this.start()
  }

  private async start() {
    const { ctx, terminalId } = this
    try {
      this.subs.push(
        ctx.terminals.onData(terminalId, (chunk) => {
          this.buf += chunk
          if (this.buf.length > KEEP_BYTES) this.buf = this.buf.slice(this.buf.length - KEEP_BYTES)
          // A working agent repaints its spinner many times a second: notify at most twice a second
          // (readers that tick on their own read `watch.state` directly).
          const now = Date.now()
          if (now - this.notifiedOutputAt > 500) {
            this.notifiedOutputAt = now
            this.set({ lastOutputAt: now })
          }
          else this.state = { ...this.state, lastOutputAt: now }
          this.scheduleScan()
        }),
      )
      this.subs.push(ctx.terminals.onExit(terminalId, () => this.set({ exited: true, prompt: null })))
      // Also starts the host's scrollback capture for this terminal (other plugins' terminals are
      // captured from the first read on), and tells whether we may read it at all.
      const seed = await ctx.terminals.readBuffer(terminalId, KEEP_BYTES)
      if (this.stopped) return
      if (seed && this.buf === '') this.buf = seed
      this.set({ hasSignal: true, error: null })
      this.scan()
    } catch (e) {
      this.set({ hasSignal: false, error: errText(e) })
    }
  }

  stop() {
    this.stopped = true
    if (this.scanTimer) clearTimeout(this.scanTimer)
    this.subs.forEach((d) => d())
    this.subs = []
    this.listeners.clear()
  }

  subscribe(cb: (s: TerminalWatchState) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private set(p: Partial<TerminalWatchState>) {
    if (this.stopped) return
    this.state = { ...this.state, ...p }
    this.listeners.forEach((l) => l(this.state))
  }

  private scheduleScan() {
    const now = Date.now()
    if (!this.scanTimer) this.firstPending = now
    else clearTimeout(this.scanTimer)
    const wait = Math.max(0, Math.min(SCAN_DEBOUNCE_MS, this.firstPending + SCAN_MAX_WAIT_MS - now))
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null
      this.scan()
    }, wait)
  }

  private scan() {
    if (this.stopped) return
    let prompt: PermissionPrompt | null = null
    try {
      prompt = detectPermissionPrompt(this.screen())
    } catch {
      prompt = null
    }
    const d = this.dismissed
    if (prompt && d && d.signature === prompt.signature && Date.now() < d.until) {
      prompt = null
      // Look again once the dismissal ends, in case the key did not take.
      if (!this.scanTimer) this.scanTimer = setTimeout(() => ((this.scanTimer = null), this.scan()), d.until - Date.now() + 50)
    }
    if (prompt?.signature !== this.state.prompt?.signature) this.set({ prompt })
  }

  /** Write raw input to the terminal. */
  async write(data: string) {
    await this.ctx.terminals.write(this.terminalId, data)
  }

  /**
   * Resolve once the terminal has printed nothing for `quietMs` (the TUI finished handling the
   * input), after at least `minMs` and at most `maxMs`. Without an output signal: after `minMs`.
   */
  async settle(minMs: number, quietMs: number, maxMs: number): Promise<void> {
    const start = Date.now()
    await sleep(minMs)
    if (!this.state.hasSignal) return
    while (Date.now() - start < maxMs) {
      const last = this.state.lastOutputAt ?? 0
      if (Date.now() - last >= quietMs) return
      await sleep(40)
    }
  }

  /**
   * Write chunks in order; before the last one (the Enter that submits) wait for the terminal to
   * settle. Claude Code processes a paste asynchronously — it reads pasted image paths and turns
   * them into `[Image #1]`, collapses long pastes — and drops an Enter that arrives meanwhile.
   */
  async send(chunks: readonly string[], o: { heavy?: boolean; clearDraft?: boolean } = {}): Promise<SendResult> {
    const cleared = o.clearDraft ? await this.clearDraft() : null
    for (let i = 0; i < chunks.length; i++) {
      // Before the Enter, and after every paste (a pasted image path is attached asynchronously).
      if (i > 0 && (i === chunks.length - 1 || chunks[i - 1].startsWith(PASTE_START))) {
        await this.settle(SUBMIT_DELAY_MS, o.heavy ? 350 : 150, o.heavy ? 4000 : 1500)
      }
      await this.write(chunks[i])
    }
    return { clearedDraft: cleared }
  }

  /**
   * Empty the CLI's input box before the chat types a message into it: text the user left there
   * would otherwise be sent with it ("hello/model sonnet"). End + Ctrl+U per line (a no-op on an
   * empty box, and it never interrupts a turn), then look again; text that does not change under
   * Ctrl+U is not editable (a placeholder). Throws when the box keeps changing but does not empty.
   * Returns the text that was cleared, or null.
   */
  private async clearDraft(): Promise<string | null> {
    if (this.state.prompt || !this.state.hasSignal) return null
    const first = inputDraft(this.screen())
    if (!first) return null
    let last = first
    for (let round = 0; round < 4; round++) {
      for (const k of clearInputKeys(last)) {
        await this.write(k)
        await sleep(25)
      }
      await this.settle(80, 120, 1200)
      const now = inputDraft(this.screen())
      if (!now) return first
      if (now === last) return round === 0 ? null : first // does not change: a placeholder
      last = now
    }
    throw new Error("Could not clear the text in the terminal's input box. Clear it there and send again.")
  }

  /** Answer the approval prompt on screen. */
  async choose(key: string) {
    this.hidePrompt()
    await this.write(key)
  }

  /**
   * Hide the prompt on screen now (it is being answered) and do not report the same prompt again
   * for `ms` — the TUI redraws without it; if it is still there afterwards the key did not take.
   */
  hidePrompt(ms: number = DISMISS_MS) {
    const p = this.state.prompt
    if (p) this.dismissed = { signature: p.signature, until: Date.now() + ms }
    this.set({ prompt: null })
  }

  /** The terminal's screen now (text lines, see `renderScreen`). Cached until new output arrives. */
  screen(): string[] {
    if (this.screenCache && this.screenCache.buf === this.buf) return this.screenCache.lines
    let lines: string[]
    try {
      lines = renderScreen(this.buf, { cols: inferCols(this.buf) })
    } catch {
      lines = []
    }
    this.screenCache = { buf: this.buf, lines }
    return lines
  }

  /** Like {@link screen}, with highlighted runs marked (`renderScreen` `marks`). Cached the same way. */
  markedScreen(): string[] {
    if (this.markedCache && this.markedCache.buf === this.buf) return this.markedCache.lines
    let lines: string[]
    try {
      lines = renderScreen(this.buf, { marks: true, cols: inferCols(this.buf) })
    } catch {
      lines = []
    }
    this.markedCache = { buf: this.buf, lines }
    return lines
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const shared = new Map<string, { watch: TerminalWatch; refs: number }>()

function acquire(ctx: PluginContext, terminalId: string): TerminalWatch {
  let e = shared.get(terminalId)
  if (!e) {
    e = { watch: new TerminalWatch(ctx, terminalId), refs: 0 }
    shared.set(terminalId, e)
  }
  e.refs++
  return e.watch
}

function release(terminalId: string) {
  const e = shared.get(terminalId)
  if (!e) return
  if (--e.refs <= 0) {
    // Released on unmount; a remount in the same tick (React strict mode) reuses it.
    setTimeout(() => {
      const cur = shared.get(terminalId)
      if (cur === e && cur.refs <= 0) {
        cur.watch.stop()
        shared.delete(terminalId)
      }
    }, 0)
  }
}

/** The shared watcher of `terminalId` and its current state. */
export function useTerminalWatch(ctx: PluginContext, terminalId: string): { watch: TerminalWatch | null; state: TerminalWatchState } {
  const [watch, setWatch] = useState<TerminalWatch | null>(null)
  const [state, setState] = useState<TerminalWatchState>(() => shared.get(terminalId)?.watch.state ?? { hasSignal: false, lastOutputAt: null, exited: false, prompt: null, error: null })
  useEffect(() => {
    const w = acquire(ctx, terminalId)
    setWatch(w)
    setState(w.state)
    const off = w.subscribe(setState)
    return () => {
      off()
      release(terminalId)
    }
  }, [ctx, terminalId])
  return { watch, state }
}
