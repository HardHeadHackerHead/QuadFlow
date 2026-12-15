/**
 * Type to the agent from the chat: the text goes to the terminal as if typed there (see
 * `input.ts` for exactly what is written). Images can be pasted or dropped; they are saved where
 * the agent can read them and their paths are appended to the message. Interaction area.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../parse'
import { cleanupImages, saveImages, type PendingImage } from './images'
import { ENTER, encodeMessageWithImages } from './input'
import { imageExt } from './paths'
import { useTerminalWatch } from './terminal'

export interface ComposerProps {
  ctx: PluginContext
  terminalId: string
  cwd: string
  /** The session transcript: tells whether a sent message actually arrived. */
  transcript?: Transcript
  /**
   * After a message went out: its text, the thumbnails (object URLs, now owned by the callee, which
   * revokes them) and the user-message count before it, for an optimistic bubble.
   */
  onSent?: (m: { text: string; images: string[]; base: number }) => void
}

/** How long to wait for a sent message to show up in the transcript before pressing Enter again. */
const CONFIRM_MS = 3000

const userCount = (t: Transcript | undefined) => (t ? t.items.reduce((n, i) => n + (i.kind === 'user' || i.kind === 'command' ? 1 : 0), 0) : 0)

const MAX_HEIGHT = 220
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

let cleanedUp = false

export function Composer({ ctx, terminalId, transcript, onSent }: ComposerProps) {
  const transcriptRef = useRef(transcript)
  transcriptRef.current = transcript
  const { watch, state } = useTerminalWatch(ctx, terminalId)
  const [text, setText] = useState('')
  const [images, setImages] = useState<PendingImage[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const imagesRef = useRef(images)
  imagesRef.current = images

  useEffect(() => {
    if (cleanedUp) return
    cleanedUp = true
    void cleanupImages(ctx)
  }, [ctx])
  // Revoke thumbnails on unmount.
  useEffect(() => () => imagesRef.current.forEach((i) => URL.revokeObjectURL(i.url)), [])

  // Autosize.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }, [text])

  const noTerminal = state.exited || (!state.hasSignal && state.error !== null)
  const disabled = !watch || noTerminal
  const placeholder = state.exited
    ? "The agent's terminal has exited."
    : !state.hasSignal && state.error
      ? `Cannot reach the terminal (${state.error}).`
      : 'Message Claude… (Enter to send, Shift+Enter for a new line, / for commands)'

  const addFiles = async (files: Iterable<File>) => {
    const added: PendingImage[] = []
    for (const f of files) {
      if (!imageExt(f.type)) continue
      if (f.size > MAX_IMAGE_BYTES) {
        setError(`${f.name || 'Image'} is larger than 20 MB.`)
        continue
      }
      const bytes = new Uint8Array(await f.arrayBuffer())
      added.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: f.name || 'image', mime: f.type, bytes, url: URL.createObjectURL(f) })
    }
    if (added.length) setImages((cur) => [...cur, ...added])
    return added.length
  }

  const removeImage = (id: string) =>
    setImages((cur) => {
      const gone = cur.find((i) => i.id === id)
      if (gone) URL.revokeObjectURL(gone.url)
      return cur.filter((i) => i.id !== id)
    })

  const send = async () => {
    if (!watch || disabled || sending) return
    if (!text.trim() && images.length === 0) return
    setSending(true)
    setError(null)
    try {
      const paths = await saveImages(ctx, terminalId, images)
      const before = userCount(transcriptRef.current)
      await watch.send(encodeMessageWithImages(text, paths), { heavy: paths.length > 0 || text.includes('\n') })
      // Not in the transcript after a while: the Enter was swallowed — press it once more. (On an
      // empty prompt, or for a message queued while the agent works, an extra Enter does nothing.)
      if (transcriptRef.current) {
        void (async () => {
          const deadline = Date.now() + CONFIRM_MS
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 250))
            if (userCount(transcriptRef.current) > before) return
          }
          if (userCount(transcriptRef.current) <= before) await watch.write(ENTER).catch(() => {})
        })()
      }
      if (onSent) onSent({ text, images: images.map((i) => i.url), base: before })
      else images.forEach((i) => URL.revokeObjectURL(i.url))
      setImages([])
      setText('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
      area.current?.focus()
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = []
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file' && imageExt(item.type)) {
        const f = item.getAsFile()
        if (f) files.push(f)
      }
    }
    if (files.length) {
      e.preventDefault()
      void addFiles(files)
    }
  }

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const onDragOver = (e: React.DragEvent) => {
    if (disabled || !hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const onDrop = (e: React.DragEvent) => {
    setDragging(false)
    if (disabled || !hasFiles(e)) return
    e.preventDefault()
    void addFiles(Array.from(e.dataTransfer.files)).then((n) => {
      if (n === 0) setError('Only PNG, JPEG, GIF and WebP images can be attached.')
    })
  }

  const canSend = !disabled && !sending && (text.trim() !== '' || images.length > 0)
  return (
    <div
      className={`qf-ac__composer${dragging ? ' qf-ac__composer--drop' : ''}${disabled ? ' qf-ac__composer--disabled' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      data-testid="agent-chat-composer"
    >
      {error && (
        <div className="qf-ac__composererr" role="alert">
          {error}
          <button className="qf-ac__x" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {images.length > 0 && (
        <div className="qf-ac__thumbs">
          {images.map((i) => (
            <div key={i.id} className="qf-ac__thumb" title={i.name}>
              <img src={i.url} alt={i.name} />
              <button className="qf-ac__thumbx" onClick={() => removeImage(i.id)} aria-label={`Remove ${i.name}`}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="qf-ac__inputrow">
        <textarea
          ref={area}
          className="qf-ac__textarea"
          rows={1}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          spellCheck
          data-testid="agent-chat-input"
        />
        <button className="qf-ac__send" onClick={() => void send()} disabled={!canSend} title="Send (Enter)" aria-label="Send" data-testid="agent-chat-send">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </div>
  )
}
