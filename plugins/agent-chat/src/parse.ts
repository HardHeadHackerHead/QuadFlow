/**
 * Transcript → chat items: the chat model (`transcript.ts`) and, for the names the plugin has
 * always used, the Claude Code parser. Parsers per agent provider live in `providers/`; pick one
 * with `chatProvider(id)` and pass it to `applyChunk` / `prependChunk`.
 */
import { applyChunkWith, prependChunkWith, type Transcript } from './transcript.ts'
import { applyClaudeLine } from './providers/claude.ts'
import type { ChatProvider } from './providers/types'

export * from './transcript.ts'

/** Apply one Claude Code transcript line. Returns false for lines that changed nothing. */
export const applyLine = applyClaudeLine

/** Apply a chunk of complete lines (`fs.readRange` / `fs.tail` with `lines: true`). Default parser: Claude Code. */
export function applyChunk(t: Transcript, text: string, provider?: ChatProvider): boolean {
  return applyChunkWith(provider?.parseLine ?? applyClaudeLine, t, text)
}

/** Parse a chunk that comes before everything parsed so far ("load earlier"). Default parser: Claude Code. */
export function prependChunk(t: Transcript, text: string, provider?: ChatProvider): Transcript {
  return prependChunkWith(provider?.parseLine ?? applyClaudeLine, t, text, provider?.olderState?.(t))
}
