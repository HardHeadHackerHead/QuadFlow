/**
 * The composer card: type to the agent from the chat. The text goes to the terminal as if typed
 * there (`input.ts`), so everything is "keys, then the CLI does it":
 *
 * - **Attachments**: images (paste, drop, or "+") go down the bracketed-paste path Claude Code
 *   turns into `[Image #N]`; other files picked with "+" become `@path` mentions (chips here,
 *   written into the message on send).
 * - **`@` menu**: fuzzy search over the project's files (`composer/fileIndex.ts`), inserts `@path`.
 * - **`/` menu** at the start: built-in commands, skills and custom commands (`composer/commands.ts`);
 *   anything unmatched is still sent as typed.
 * - **Footer**: "+", the permission-mode and model pills, the context ring and ONE button that is
 *   Send (idle), Stop (working, nothing typed: Esc) or Queue (working with text; Ctrl+Enter sends now).
 * - **Up / Down** in an empty composer: take the CLI's queue back for editing when there is one
 *   (`ComposerArea` / `useQueueEditor`), else browse earlier prompts.
 *
 * Interaction area; mounted by `composer/ComposerArea.tsx` below the dock.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ModelInfo, PluginContext } from '@quadflow/plugin-api'
import type { Transcript } from '../parse'
import { cleanupImages, saveImages, type PendingImage } from './images'
import { ENTER, encodeMessage, encodeMessageWithImages, encodeSendNow, hasMention } from './input'
import { imageExt } from './paths'
import type { TerminalWatch, TerminalWatchState } from './terminal'
import { SEND_NOW } from '../composer/keys'
import { slashCommands } from '../composer/commands'
import { filterCommands, slashQuery, sourceLabel, type SlashCommand } from '../composer/slash'
import { projectFiles, type FileIndex } from '../composer/fileIndex'
import { IMAGE_EXTS, absForAgent, baseName, extOf, mentionQuery, mentionToken, pathForAgent, rankPaths, tokenRanges, touchedFiles } from '../composer/mentions'
import { NOT_BROWSING, caretAtEdge, promptHistory, stepHistory, type HistoryCursor } from '../composer/history'
import { contextWindowFor, placeholderFor, sendAction } from '../composer/footer'
import { Menu, useDismiss, type MenuItem } from '../composer/Menu'
import { ContextRing, ModePill, ModelPill } from '../composer/Pills'
import { draftHolds, loadDrafts, peekDraft, saveDraft } from '../composer/drafts'
import { IconArrowUp, IconAt, IconFile, IconFolder, IconPaperclip, IconPlus, IconQueue, IconSlash, IconSpark, IconStop, IconX } from '../composer/icons'

/** A message that went out: for the optimistic bubble (or the "Queuing…" dock row). */
export interface SentMessage {
  text: string
  /** Object URLs of attached images, now owned by the callee (which revokes them). */
  images: string[]
  /** User messages in the transcript before it. */
  base: number
  /** Sent while the agent worked: it waits in the CLI's queue. */
  queued: boolean
}

export interface ComposerProps {
  ctx: PluginContext
  terminalId: string
  providerId: string
  cwd: string
  /** The provider's display name ("Claude Code"). */
  agent: string
  transcript?: Transcript
  watch: TerminalWatch | null
  termState: TerminalWatchState
  working: boolean
  /** An approval prompt is open in the terminal. */
  approvalOpen: boolean
  /** Editing messages taken back from the queue (their count), 0 otherwise. */
  editingQueue: number
  /** The CLI has queued messages of yours that Up can take back. */
  canEditQueue: boolean
  onSent: (m: SentMessage) => void
  onStop: () => void
  onSendNow: () => void
  onEditQueue: () => void
  /** Esc while editing the queue: put the text back as it was. */
  onCancelEdit: () => void
  notify: (text: string, tone: 'info' | 'error') => void
}

export interface ComposerHandle {
  setText(text: string): void
  /** Add `text` after what is typed (a space between), caret at the end. */
  insertText(text: string): void
  focus(): void
}

/** How long to wait for a sent message to show up in the transcript before pressing Enter again. */
const CONFIRM_MS = 3000
const MAX_HEIGHT = 220
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MODEL_PENDING_MS = 15_000

const userCount = (t: Transcript | undefined) => (t ? t.items.reduce((n, i) => n + (i.kind === 'user' || i.kind === 'command' ? 1 : 0), 0) : 0)
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

interface FileChip {
  id: string
  /** Absolute path (picked or dropped). */
  path: string
  name: string
  dir?: boolean
}

/** `ui.onFileDrop` (plugin API 1.5, newer hosts): OS file drags over a tile. Typed here until plugin-api has it. */
interface FileDropEvent {
  paths: string[]
  instanceId?: string
  terminalId?: string
  kind: 'enter' | 'over' | 'drop' | 'leave'
  x?: number
  y?: number
}
type FileDropUi = { onFileDrop?: (cb: (e: FileDropEvent) => void) => () => void }

type MenuKind = 'slash' | 'mention' | 'plus'

let cleanedUp = false

/** The text with `@path` / leading `/command` tokens marked, for the highlight layer behind the textarea. */
function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const r of tokenRanges(text)) {
    if (r.start > at) out.push(text.slice(at, r.start))
    out.push(
      <mark key={r.start} className={`qf-ac__tok qf-ac__tok--${r.kind}`}>
        {text.slice(r.start, r.end)}
      </mark>,
    )
    at = r.end
  }
  out.push(text.slice(at) + '​')
  return out
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(p, ref) {
  const { ctx, terminalId, providerId, cwd, transcript, watch, termState, working, notify } = p
  const transcriptRef = useRef(transcript)
  transcriptRef.current = transcript
  // The unsent draft of this chat comes back after a remount (a project switch; composer/drafts.ts).
  const [initial] = useState(() => peekDraft<PendingImage>(terminalId))
  const [text, setText] = useState(() => initial?.text ?? '')
  const [caret, setCaret] = useState(() => initial?.caret ?? 0)
  const [images, setImages] = useState<PendingImage[]>(() => initial?.images ?? [])
  const [files, setFiles] = useState<FileChip[]>(() => initial?.files ?? [])
  /** The stored draft was looked at: from now on every change is remembered. */
  const [draftReady, setDraftReady] = useState(() => !!initial)
  const [sending, setSending] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [menuOff, setMenuOff] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [plusOpen, setPlusOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [history, setHistory] = useState<HistoryCursor>(NOT_BROWSING)
  const [commands, setCommands] = useState<SlashCommand[] | null>(null)
  const [index, setIndex] = useState<FileIndex | null>(null)
  const [indexing, setIndexing] = useState(false)
  const [models, setModels] = useState<ModelInfo[]>([])
  const [modelPending, setModelPending] = useState<{ label: string; base: number; model: string | undefined; command: string | undefined; at: number } | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const hl = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const imagesRef = useRef(images)
  imagesRef.current = images
  const closePlus = useCallback(() => setPlusOpen(false), [])
  useDismiss(plusOpen, card, closePlus)

  useImperativeHandle(ref, () => ({
    setText(t: string) {
      setText(t)
      setHistory(NOT_BROWSING)
      requestAnimationFrame(() => {
        const el = area.current
        if (!el) return
        el.focus()
        el.setSelectionRange(t.length, t.length)
        setCaret(t.length)
      })
    },
    insertText(t: string) {
      const cur = area.current?.value ?? ''
      const next = cur.trim() ? `${cur.replace(/\s+$/, '')} ${t}` : t
      setText(next)
      setHistory(NOT_BROWSING)
      requestAnimationFrame(() => {
        const el = area.current
        if (!el) return
        el.focus()
        el.setSelectionRange(next.length, next.length)
        setCaret(next.length)
      })
    },
    focus() {
      area.current?.focus()
    },
  }))

  useEffect(() => {
    if (cleanedUp) return
    cleanedUp = true
    void cleanupImages(ctx)
  }, [ctx])
  // Revoke thumbnails on unmount (not those the remembered draft keeps for the next mount).
  useEffect(() => () => imagesRef.current.forEach((i) => draftHolds(terminalId, i.id) || URL.revokeObjectURL(i.url)), [])

  // The draft: restored (from storage, after an app restart) and remembered as it changes.
  useEffect(() => {
    if (draftReady) return
    let alive = true
    void loadDrafts(ctx).then(() => {
      if (!alive) return
      const d = peekDraft<PendingImage>(terminalId)
      const el = area.current
      if (d && (el?.value ?? '') === '') {
        setText(d.text)
        setFiles(d.files)
        if (d.images.length) setImages(d.images)
        setCaret(d.caret)
        requestAnimationFrame(() => area.current?.setSelectionRange(d.caret, d.caret))
      }
      setDraftReady(true)
    })
    return () => {
      alive = false
    }
  }, [ctx, terminalId, draftReady])
  // The caret where it was (without taking the focus), once the text box is there.
  const caretPlaced = useRef(!initial)
  useLayoutEffect(() => {
    if (caretPlaced.current || !initial || !area.current) return
    caretPlaced.current = true
    area.current.setSelectionRange(initial.caret, initial.caret)
  })
  useEffect(() => {
    if (draftReady) saveDraft(ctx, terminalId, { text, caret, files, images, at: Date.now() })
  }, [ctx, terminalId, draftReady, text, caret, files, images])
  useEffect(() => {
    let alive = true
    ctx.agents
      .models(providerId)
      .then((m) => alive && setModels(m))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [ctx, providerId])

  // Autosize (one line → MAX_HEIGHT, then scroll).
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
    if (hl.current) hl.current.scrollTop = el.scrollTop
  }, [text])

  // The model switch is confirmed by the transcript: the /model command or a new model.
  const meta = transcript?.meta
  useEffect(() => {
    if (!modelPending) return
    // Answered: a /model result (switched, or kept after "No, go back"), a new model, or a message.
    if (userCount(transcript) > modelPending.base || meta?.model !== modelPending.model || meta?.modelCommand !== modelPending.command) setModelPending(null)
    const t = setTimeout(() => setModelPending(null), Math.max(0, modelPending.at + MODEL_PENDING_MS - Date.now()))
    return () => clearTimeout(t)
  }, [modelPending, transcript, meta?.model, meta?.modelCommand])

  const noTerminal = termState.exited || (!termState.hasSignal && termState.error !== null)
  const disabled = !watch || noTerminal
  const hasContent = text.trim() !== '' || images.length > 0 || files.length > 0
  const action = sendAction({ hasContent, working, disabled: disabled || sending })
  const placeholder = placeholderFor({
    agent: p.agent,
    exited: termState.exited,
    unreachable: !termState.hasSignal && termState.error ? termState.error : null,
    working,
    editingQueue: p.editingQueue > 0,
  })

  // ---- menus -------------------------------------------------------------------------------------

  const project = ctx.project.current()
  const sq = slashQuery(text, caret)
  const mq = sq === null ? mentionQuery(text, caret) : null
  const menuKey = sq !== null ? `slash:${text.split(/\s/)[0]}` : mq ? `mention:${mq.start}:${mq.query}` : null
  const menuKind: MenuKind | null = plusOpen ? 'plus' : menuKey && menuKey !== menuOff && focused && !disabled ? (sq !== null ? 'slash' : 'mention') : null

  // Load what the menus list the first time they open.
  useEffect(() => {
    if (menuKind === 'slash' && commands === null) void slashCommands(ctx, providerId).then(setCommands)
    if (menuKind === 'mention' && index === null && !indexing) {
      const pr = projectFiles(ctx)
      if (pr) {
        setIndexing(true)
        void pr.then(setIndex).finally(() => setIndexing(false))
      }
    }
  }, [menuKind, commands, index, indexing, ctx, providerId])

  const boost = useMemo(() => {
    const m = new Map<string, number>()
    if (!project || !transcript) return m
    touchedFiles(transcript.items, project.root).forEach((f, i, all) => m.set(f, Math.max(m.get(f) ?? 0, 1 + i / all.length)))
    return m
  }, [project, transcript])

  const slashItems = useMemo(() => (menuKind === 'slash' && commands ? filterCommands(sq ?? '', commands, 60) : []), [menuKind, commands, sq])
  const mentionItems = useMemo(() => (menuKind === 'mention' && index ? rankPaths(mq?.query ?? '', index.paths, boost, 8) : []), [menuKind, index, mq?.query, boost])

  const plusItems: (MenuItem & { run: () => void })[] = [
    { key: 'attach', title: 'Attach files…', detail: 'images attach, other files become @mentions', icon: <IconPaperclip />, run: () => void pickFiles() },
    { key: 'mention', title: 'Mention a file', detail: '@', icon: <IconAt />, run: () => insertAtCaret('@') },
    { key: 'commands', title: 'Commands & skills', detail: '/', icon: <IconSlash />, run: () => startSlash() },
  ]

  const menuCount = menuKind === 'slash' ? slashItems.length : menuKind === 'mention' ? mentionItems.length : menuKind === 'plus' ? plusItems.length : 0
  useEffect(() => setActive(0), [menuKind, sq, mq?.query])

  const setTextCaret = (t: string, c: number) => {
    setText(t)
    setHistory(NOT_BROWSING)
    requestAnimationFrame(() => {
      const el = area.current
      if (!el) return
      el.focus()
      el.setSelectionRange(c, c)
      setCaret(c)
    })
  }

  const insertAtCaret = (s: string) => {
    const el = area.current
    const at = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? at
    const before = text.slice(0, at)
    const pad = s.startsWith('@') && before && !/\s$/.test(before) ? ' ' : ''
    setMenuOff(null)
    setTextCaret(before + pad + s + text.slice(end), at + pad.length + s.length)
  }

  const startSlash = () => {
    if (text.startsWith('/')) return setTextCaret(text, 1)
    setMenuOff(null)
    setTextCaret('/' + text, 1)
  }

  /** Accept a `/` row: insert `/name ` (or send it when it takes no arguments and `run`). */
  const acceptSlash = (c: SlashCommand, run: boolean) => {
    const word = /^\/\S*/.exec(text)?.[0] ?? '/'
    const rest = text.slice(word.length).replace(/^\s+/, '')
    if (run && c.noArgs && !rest) {
      void send({ override: `/${c.name}` })
      return
    }
    const next = `/${c.name} ${rest}`
    setTextCaret(next, c.name.length + 2)
  }

  const acceptMention = (rel: string) => {
    if (!mq || !project) return
    const token = mentionToken(pathForAgent(rel, project.root, cwd))
    const dir = rel.endsWith('/')
    const after = text.slice(caret).replace(/^\S*/, '')
    const lead = text.slice(0, mq.start)
    // A folder keeps the menu open to go deeper; a file ends the mention with a space.
    const insert = dir ? token : `${token} `
    setTextCaret(lead + insert + (dir ? after : after.replace(/^ /, '')), lead.length + insert.length)
  }

  const pick = (i: number, run = false) => {
    if (menuKind === 'slash' && slashItems[i]) acceptSlash(slashItems[i], run)
    else if (menuKind === 'mention' && mentionItems[i]) acceptMention(mentionItems[i])
    else if (menuKind === 'plus' && plusItems[i]) {
      setPlusOpen(false)
      plusItems[i].run()
    }
  }

  // ---- attachments -------------------------------------------------------------------------------

  const addImageFiles = async (list: Iterable<File>) => {
    const added: PendingImage[] = []
    for (const f of list) {
      if (!imageExt(f.type)) continue
      if (f.size > MAX_IMAGE_BYTES) {
        notify(`${f.name || 'Image'} is larger than 20 MB.`, 'error')
        continue
      }
      const bytes = new Uint8Array(await f.arrayBuffer())
      added.push({ id: uid(), name: f.name || 'image', mime: f.type, bytes, url: URL.createObjectURL(f) })
    }
    if (added.length) setImages((cur) => [...cur, ...added])
    return added.length
  }

  async function pickFiles() {
    let picked: string[] | null
    try {
      picked = await ctx.ui.pickFile({ multiple: true })
    } catch (e) {
      notify(`Could not open the file picker: ${e instanceof Error ? e.message : String(e)}`, 'error')
      return
    }
    if (picked?.length) await addPaths(picked)
  }

  /**
   * Attach files by absolute path (picked, or dropped from the OS): images as thumbnails (sent
   * by path, Claude Code attaches them), anything else — folders too — as `@path` chips.
   */
  async function addPaths(paths: readonly string[]) {
    const imgs: PendingImage[] = []
    const chips: FileChip[] = []
    for (const path of paths) {
      const ext = extOf(path)
      if (IMAGE_EXTS.has(ext)) {
        try {
          const bytes = await ctx.fs.readBytes(path, 'absolute')
          if (bytes.byteLength > MAX_IMAGE_BYTES) {
            notify(`${baseName(path)} is larger than 20 MB.`, 'error')
            continue
          }
          const mime = MIME[ext]
          imgs.push({ id: uid(), name: baseName(path), mime, bytes, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })), path })
          continue
        } catch {
          // Not readable here: mention it instead (the agent reads it by path).
        }
      }
      let dir = false
      try {
        dir = (await ctx.fs.stat(path, 'absolute'))?.kind === 'dir'
      } catch {
        // unknown: a file
      }
      chips.push({ id: uid(), path, name: baseName(path), dir })
    }
    if (imgs.length) setImages((cur) => [...cur, ...imgs])
    if (chips.length) setFiles((cur) => [...cur, ...chips])
    area.current?.focus()
  }

  const removeImage = (id: string) =>
    setImages((cur) => {
      const gone = cur.find((i) => i.id === id)
      if (gone) URL.revokeObjectURL(gone.url)
      return cur.filter((i) => i.id !== id)
    })

  // ---- sending -----------------------------------------------------------------------------------

  const send = async (o: { now?: boolean; override?: string } = {}) => {
    if (!watch || disabled || sending) return
    const typed = o.override ?? text
    const mentions = o.override ? [] : files.map((f) => mentionToken(absForAgent(f.path, cwd)))
    const body = [mentions.join(' '), typed.trim()].filter(Boolean).join(' ')
    const imgs = o.override ? [] : images
    if (!body && imgs.length === 0) {
      if (o.now && working) p.onSendNow()
      return
    }
    setSending(true)
    try {
      const paths = await saveImages(ctx, terminalId, imgs)
      const before = userCount(transcriptRef.current)
      const paste = hasMention(body) && !body.startsWith('/')
      let chunks = encodeMessageWithImages(body, paths, { paste })
      const now = !!o.now && working
      if (now) chunks = encodeSendNow(chunks, SEND_NOW)
      const r = await watch.send(chunks, { heavy: paths.length > 0 || body.includes('\n'), clearDraft: true })
      if (r.clearedDraft) notify(clearedNote(r.clearedDraft), 'info')
      // Not in the transcript after a while: the Enter was swallowed — press it once more. (On an
      // empty prompt, or for a message queued while the agent works, an extra Enter does nothing.)
      if (transcriptRef.current && !now) {
        void (async () => {
          const deadline = Date.now() + CONFIRM_MS
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 250))
            if (userCount(transcriptRef.current) > before || (transcriptRef.current?.queued?.length ?? 0) > 0) return
          }
          if (userCount(transcriptRef.current) <= before) await watch.write(ENTER).catch(() => {})
        })()
      }
      p.onSent({ text: body, images: imgs.map((i) => i.url), base: before, queued: working && !now })
      if (!o.override) {
        setImages([])
        setFiles([])
      }
      setText('')
      setHistory(NOT_BROWSING)
      setMenuOff(null)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setSending(false)
      area.current?.focus()
    }
  }

  const pickModel = (id: string) => {
    if (!watch || disabled) return
    const m = models.find((x) => x.id === id)
    setModelPending({ label: m?.shortLabel || m?.label || id, base: userCount(transcriptRef.current), model: meta?.model, command: meta?.modelCommand, at: Date.now() })
    watch
      .send(encodeMessage(`/model ${id}`), { clearDraft: true })
      .then((r) => r.clearedDraft && notify(clearedNote(r.clearedDraft), 'info'))
      .catch((e: unknown) => {
        setModelPending(null)
        notify(e instanceof Error ? e.message : `Could not write to the terminal: ${String(e)}`, 'error')
      })
  }

  // ---- keys --------------------------------------------------------------------------------------

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    const el = e.currentTarget
    if (menuKind && menuCount > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : menuCount - 1)) % menuCount)
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) || e.key === 'Tab') {
        e.preventDefault()
        pick(active, e.key === 'Enter')
        return
      }
    }
    if (e.key === 'Escape') {
      if (menuKind) {
        e.preventDefault()
        if (menuKind === 'plus') setPlusOpen(false)
        else setMenuOff(menuKey)
        return
      }
      if (p.editingQueue > 0) {
        e.preventDefault()
        p.onCancelEdit()
        return
      }
      if (working && !hasContent) {
        e.preventDefault()
        p.onStop()
      }
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey) {
      e.preventDefault()
      void send({ now: e.ctrlKey })
      return
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const dir = e.key === 'ArrowUp' ? -1 : 1
      const empty = text === '' && images.length === 0 && files.length === 0
      if (dir === -1 && empty && history.index === null && p.canEditQueue) {
        e.preventDefault()
        p.onEditQueue()
        return
      }
      const browsing = history.index !== null
      if ((empty || browsing) && caretAtEdge(text, el.selectionStart, dir)) {
        const step = stepHistory(promptHistory(transcript?.items ?? []), history, dir, text)
        if (step) {
          e.preventDefault()
          setText(step.text)
          setHistory(step.cursor)
          requestAnimationFrame(() => {
            const a = area.current
            if (!a) return
            const c = dir === -1 ? 0 : step.text.length
            a.setSelectionRange(c, c)
            setCaret(c)
          })
        }
      }
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const list: File[] = []
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file' && imageExt(item.type)) {
        const f = item.getAsFile()
        if (f) list.push(f)
      }
    }
    if (list.length) {
      e.preventDefault()
      void addImageFiles(list)
    }
  }

  const hasFilesDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const onDragOver = (e: React.DragEvent) => {
    if (disabled || !hasFilesDrag(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const onDrop = (e: React.DragEvent) => {
    setDragging(false)
    if (disabled || !hasFilesDrag(e)) return
    e.preventDefault()
    void addImageFiles(Array.from(e.dataTransfer.files)).then((n) => {
      if (n === 0) notify('Only images can be dropped here — use + to attach other files.', 'info')
    })
  }

  // OS file drops (Explorer, desktop) arrive through the host, not as HTML5 drops.
  const dropTarget = useRef({ addPaths, disabled })
  dropTarget.current = { addPaths, disabled }
  useEffect(() => {
    const ui = ctx.ui as unknown as FileDropUi
    if (!ctx.api.has('ui.onFileDrop') || typeof ui.onFileDrop !== 'function') return
    const off = ui.onFileDrop((e) => {
      if (e.terminalId !== terminalId) return setDragging(false)
      if (e.kind === 'enter' || e.kind === 'over') setDragging(!dropTarget.current.disabled)
      else if (e.kind === 'leave') setDragging(false)
      else {
        setDragging(false)
        if (!dropTarget.current.disabled && e.paths.length) void dropTarget.current.addPaths(e.paths)
      }
    })
    return () => off()
  }, [ctx, terminalId])

  const syncCaret = () => setCaret(area.current?.selectionStart ?? 0)

  // ---- render ------------------------------------------------------------------------------------

  let menu: ReactNode = null
  if (menuKind === 'plus') {
    menu = <Menu testId="agent-chat-plusmenu" className="qf-ac__menu--plus" items={plusItems} active={active} onHover={setActive} onPick={(i) => pick(i)} />
  } else if (menuKind === 'slash') {
    menu = (
      <Menu
        testId="agent-chat-slashmenu"
        heading="Commands & skills"
        items={slashItems.map((c) => ({
          key: `${c.source}:${c.name}`,
          icon: c.skill ? <IconSpark /> : <IconSlash />,
          title: (
            <>
              /{c.name}
              {c.argHint && <span className="qf-ac__menuarg"> {c.argHint}</span>}
            </>
          ),
          detail: c.description,
          badge: sourceLabel(c),
        }))}
        active={active}
        onHover={setActive}
        onPick={(i) => pick(i)}
        empty={commands === null ? 'Loading…' : `No match — Enter sends it to ${p.agent} as typed.`}
        footer={
          <>
            <kbd>↑</kbd>
            <kbd>↓</kbd> choose · <kbd>Tab</kbd> insert · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close
          </>
        }
      />
    )
  } else if (menuKind === 'mention') {
    menu = (
      <Menu
        testId="agent-chat-mentionmenu"
        heading={mq?.query ? 'Files' : 'Files — type to search'}
        items={mentionItems.map((rel) => {
          const dir = rel.endsWith('/')
          const name = baseName(rel)
          const parent = rel.slice(0, rel.length - name.length - (dir ? 1 : 0)).replace(/\/$/, '')
          return { key: rel, icon: dir ? <IconFolder /> : <IconFile />, title: dir ? `${name}/` : name, detail: parent }
        })}
        active={active}
        onHover={setActive}
        onPick={(i) => pick(i)}
        empty={!project ? 'Open a project to search its files.' : indexing || !index ? 'Listing the project…' : mq?.query ? 'No matching files.' : 'Type to search the project.'}
        footer={index?.partial ? 'Large project: only part of it is searched.' : undefined}
      />
    )
  }

  const sendTitle =
    action === 'stop' ? 'Stop the agent (Esc)' : action === 'queue' ? `Queue — ${p.agent} reads it at its next step (Ctrl+Enter sends now)` : action === 'send' ? 'Send (Enter)' : 'Send'
  const editing = p.editingQueue > 0

  return (
    <div
      ref={card}
      className={`qf-ac__cbox${dragging ? ' qf-ac__cbox--drop' : ''}${disabled ? ' qf-ac__cbox--disabled' : ''}${editing ? ' qf-ac__cbox--editing' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onMouseDown={(e) => {
        // A click on the card's background focuses the text (`cursor: text`).
        const t = e.target as HTMLElement
        if (t === e.currentTarget || t.classList.contains('qf-ac__footer') || t.classList.contains('qf-ac__field')) {
          e.preventDefault()
          area.current?.focus()
        }
      }}
      data-testid="agent-chat-composer"
    >
      {menu && <div className="qf-ac__menuanchor">{menu}</div>}
      {(images.length > 0 || files.length > 0) && (
        <div className="qf-ac__shelf">
          {images.map((i) => (
            <div key={i.id} className="qf-ac__att" title={i.path ?? i.name}>
              <img src={i.url} alt={i.name} />
              <button className="qf-ac__attx" onClick={() => removeImage(i.id)} aria-label={`Remove ${i.name}`}>
                <IconX />
              </button>
            </div>
          ))}
          {files.map((f) => (
            <span key={f.id} className="qf-ac__chip" title={f.path}>
              {f.dir ? <IconFolder /> : <IconFile />}
              <span className="qf-ac__chipname">{f.name}</span>
              <button className="qf-ac__chipx" onClick={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))} aria-label={`Remove ${f.name}`}>
                <IconX />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="qf-ac__field">
        <div className="qf-ac__hl" ref={hl} aria-hidden>
          {highlight(text)}
        </div>
        <textarea
          ref={area}
          className="qf-ac__textarea"
          rows={1}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
            if (history.index !== null) setHistory(NOT_BROWSING)
          }}
          onSelect={syncCaret}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onClick={syncCaret}
          onKeyUp={(e) => {
            if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) syncCaret()
          }}
          onScroll={(e) => {
            if (hl.current) hl.current.scrollTop = e.currentTarget.scrollTop
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          spellCheck
          aria-label={`Message ${p.agent}`}
          data-testid="agent-chat-input"
        />
      </div>
      <div className="qf-ac__footer">
        <button
          type="button"
          className={`qf-ac__iconbtn qf-ac__plus${plusOpen ? ' qf-ac__iconbtn--on' : ''}`}
          onClick={() => {
            setActive(0)
            setPlusOpen((o) => !o)
          }}
          disabled={disabled}
          title="Attach files, mention a file, commands"
          aria-label="Add"
          data-testid="agent-chat-plus"
        >
          <IconPlus />
        </button>
        {providerId === 'claude-code' && (
          <ModePill ctx={ctx} terminalId={terminalId} watch={watch} recorded={meta?.permissionMode} blocked={p.approvalOpen} disabled={disabled} notify={notify} />
        )}
        <ModelPill providerId={providerId} models={models} current={meta?.model} pending={modelPending?.label ?? null} disabled={disabled} onPick={pickModel} />
        <span className="qf-ac__spacer" />
        <ContextRing tokens={meta?.contextTokens} window={contextWindowFor(meta?.contextWindow, meta?.model, models)} />
        <button
          type="button"
          className={`qf-ac__send qf-ac__send--${action}`}
          onClick={() => (action === 'stop' ? p.onStop() : void send())}
          disabled={action === 'idle'}
          title={sendTitle}
          aria-label={action === 'stop' ? 'Stop' : action === 'queue' ? 'Queue' : 'Send'}
          data-testid={action === 'stop' ? 'agent-chat-stop' : 'agent-chat-send'}
          data-action={action}
        >
          {action === 'stop' ? <IconStop /> : action === 'queue' ? <IconQueue /> : <IconArrowUp />}
        </button>
      </div>
      {dragging && <div className="qf-ac__dropmask">Drop to attach — images attach, other files become @mentions</div>}
    </div>
  )
})

/** Notice after the text left in the CLI's input box was cleared before sending. */
export function clearedNote(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return `Cleared "${one.length > 60 ? `${one.slice(0, 57)}…` : one}" from the terminal's input first.`
}
