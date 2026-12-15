/**
 * Edit / remove queued messages (Claude Code): runs the `queueEdit.ts` state machine — press Up in
 * the terminal, wait for the transcript's `popAll`, clear the CLI's input box with `Ctrl+U`s, then
 * hand the text to the composer (edit) or queue the remaining messages again (remove one).
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../transcript'
import type { TerminalWatch } from '../interaction/terminal'
import { encodeMessage, hasMention } from '../interaction/input'
import { renderScreen } from '../interaction/screen'
import { clearInputKeys, UP } from './keys'
import { IDLE, failureText, pulledText, queueEditStep, survivors, type QueueEditState, type QueueIntent } from './queueEdit'

const KEY_GAP_MS = 25
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export interface QueueEditorOptions {
  ctx: PluginContext
  terminalId: string
  watch: TerminalWatch | null
  transcript: Transcript | undefined
  /** Claude Code with a followed terminal. */
  enabled: boolean
  /** The queued messages, now out of the CLI: put them into the composer. */
  onPulled: (texts: string[]) => void
  notify: (text: string, tone: 'info' | 'error') => void
}

/** Is `needle`'s beginning still on the last lines of the terminal screen? */
async function stillOnScreen(ctx: PluginContext, terminalId: string, needle: string): Promise<boolean> {
  const probe = needle.split('\n')[0].trim().slice(0, 24)
  if (probe.length < 4) return false
  try {
    const lines = renderScreen(await ctx.terminals.readBuffer(terminalId, 64 * 1024))
    return lines.slice(-6).some((l) => l.includes(probe))
  } catch {
    return false
  }
}

export function useQueueEditor(o: QueueEditorOptions): { state: QueueEditState; busy: boolean; start: (intent: QueueIntent) => void } {
  const [state, dispatch] = useReducer(queueEditStep, IDLE)
  const opts = useRef(o)
  opts.current = o
  const handled = useRef<QueueEditState | null>(null)

  const start = useCallback((intent: QueueIntent) => {
    const { transcript, watch, enabled, notify } = opts.current
    if (!enabled || !watch || !transcript) {
      notify(failureText('unsupported'), 'error')
      return
    }
    const texts = (transcript.queued ?? []).map((q) => q.text)
    if (texts.length === 0) return
    dispatch({ type: 'start', texts, pops: transcript.meta?.queuePops ?? 0, now: Date.now(), intent })
    watch.write(UP).catch((e: unknown) => {
      dispatch({ type: 'reset' })
      notify(`Could not write to the terminal: ${e instanceof Error ? e.message : String(e)}`, 'error')
    })
  }, [])

  // Pulling: watch the transcript and the clock.
  const t = o.transcript
  useEffect(() => {
    if (state.phase !== 'pulling') return
    const observe = () => dispatch({ type: 'observe', pops: opts.current.transcript?.meta?.queuePops ?? 0, queued: opts.current.transcript?.queued?.length ?? 0, now: Date.now() })
    observe()
    const timer = setInterval(observe, 200)
    return () => clearInterval(timer)
  }, [state.phase, t?.rev])

  // Side effects of the other phases, once per state.
  useEffect(() => {
    if (handled.current === state) return
    handled.current = state
    const { ctx, terminalId, watch, notify, onPulled } = opts.current
    if (state.phase === 'clearing') {
      void (async () => {
        try {
          if (watch) for (const k of clearInputKeys(pulledText(state.texts))) {
            await watch.write(k)
            await sleep(KEY_GAP_MS)
          }
          await sleep(150)
          if (await stillOnScreen(ctx, terminalId, state.texts[0])) notify("Part of the queued text may still be in the terminal's input box — check the terminal before sending.", 'info')
        } catch (e) {
          notify(`Could not clear the terminal's input box: ${e instanceof Error ? e.message : String(e)}`, 'error')
        }
        dispatch({ type: 'cleared' })
      })()
    } else if (state.phase === 'done') {
      if (state.intent.kind === 'edit') {
        onPulled(state.texts)
        dispatch({ type: 'reset' })
      } else {
        const keep = survivors(state.texts, state.intent.index)
        void (async () => {
          try {
            for (const text of keep) if (watch) await watch.send(encodeMessage(text, { paste: hasMention(text) }))
          } catch (e) {
            notify(`Could not queue the other messages again: ${e instanceof Error ? e.message : String(e)}`, 'error')
          }
          dispatch({ type: 'reset' })
        })()
      }
    } else if (state.phase === 'failed') {
      notify(failureText(state.reason), state.reason === 'timeout' ? 'error' : 'info')
      dispatch({ type: 'reset' })
    }
  }, [state])

  const busy = state.phase === 'pulling' || state.phase === 'clearing' || state.phase === 'done'
  return { state, busy, start }
}
