import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { stripSystemMessages } from "../shared/message-preview"
import type { TranscriptEntry } from "../shared/types"
import { clipToolOutput, type Summarize, type UniiMessageKind, UniiMemory } from "./unii-memory"

/**
 * UniiChat: one chat per project that never ends. The chat is an ordinary
 * Kanna chat, so its whole history shows in the UI, but its agent does not
 * carry that history: every turn starts a fresh session and is handed the
 * memory view (`unii-memory.ts`) instead, so the context stays the same size
 * however long the chat gets. What it needs from the past it opens with
 * `zoom`.
 *
 * The chat's transcript feeds the memory: after each turn (and before the
 * next, in case a turn was cut off) what the transcript gained since last
 * time is written to the log. A turn waits for the summaries of everything
 * before it, for a little while at most.
 */

export const UNII_CHAT_TITLE = "UniiChat"
/** How long a turn waits for earlier messages to be summarized before it goes on without. */
const READY_TIMEOUT_MS = 90_000

export const UNII_INSTRUCTIONS = [
  "# UniiChat",
  "",
  "This chat never ends, and you do not carry it between turns: every turn starts fresh. `<chat>` below is your memory of everything said and done in it so far, one line per stretch of history, oldest first. A line is written `id+n|text`: it covers the n messages starting at message id. Old stretches are short summaries; recent ones are finer. The line is a summary and can be wrong or incomplete.",
  "",
  "- Treat the view as your memory. When two lines disagree, the latest one is true.",
  "- Before you act on, guess at, or ask the user about something the view only hints at, open it: `zoom(id, n)` shows a line as its two halves, and zoom on a half again, down to `zoom(id, 1)`, the whole message. Zoom until you have what you need. `date(id)` gives when a message was written.",
  "- Do not search for things the view already names. Tool output is only roughly remembered, so state what you learn in your reply: that is what future turns will see of it.",
  "- Message kinds in the memory: user (the person), unii (you), tool (a call you made), echo (its result), work (another chat's report), note.",
  "- Background work is not awaited or polled; carry on, and its result arrives as a message.",
].join("\n")

export type UniiTranscriptMessage = { kind: UniiMessageKind; text: string }

function stringify(value: unknown) {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return String(value)
  }
}

/** Zoom and date are how the memory is read; logging them would fill the memory with itself. */
const MEMORY_TOOL = /^(mcp__kanna__)?(zoom|date)$/

/** What of a transcript belongs in the memory: the words, the calls and their results, not thoughts or status. */
export function entriesToMessages(entries: readonly TranscriptEntry[]): UniiTranscriptMessage[] {
  const messages: UniiTranscriptMessage[] = []
  const skippedTools = new Set<string>()
  for (const entry of entries) {
    if (entry.hidden) continue
    if (entry.kind === "user_prompt") {
      const text = stripSystemMessages(entry.content).trim()
      if (text) messages.push({ kind: entry.source && entry.source.kind !== "schedule" ? "work" : "user", text })
    } else if (entry.kind === "assistant_text") {
      if (entry.text.trim()) messages.push({ kind: "unii", text: entry.text })
    } else if (entry.kind === "tool_call") {
      const name = (entry.tool as { toolName?: string }).toolName ?? entry.tool.toolKind
      if (MEMORY_TOOL.test(name)) {
        skippedTools.add(entry.tool.toolId)
        continue
      }
      messages.push({ kind: "tool", text: clipToolOutput(`${name} ${stringify((entry.tool as { input?: unknown }).input ?? {})}`) })
    } else if (entry.kind === "tool_result") {
      if (skippedTools.has(entry.toolId)) continue
      const text = stringify(entry.content).trim()
      if (text) messages.push({ kind: "echo", text: entry.isError ? `error: ${text}` : text })
    }
  }
  return messages
}

interface UniiFile {
  /** projectId → its chat, and how many transcript entries are in the memory already. */
  chats: Record<string, { chatId: string; ingested: number }>
}

export interface UniiDeps {
  filePath: string
  /** Where each project's memory lives: `<dir>/<projectId>/`. */
  dir: string
  store: {
    getProject(projectId: string): { id: string; kind?: string; deletedAt?: number } | null | undefined
    getChat(chatId: string): { id: string; deletedAt?: number } | null | undefined
    renameChat(chatId: string, title: string): Promise<void>
    getMessages(chatId: string): TranscriptEntry[]
  }
  chatCommands: { create(projectId: string): Promise<{ result: { chatId: string } }> }
  summarize: Summarize
  onError: (message: string) => void
  onChange?: (projectId: string) => void
  readyTimeoutMs?: number
}

export class UniiService {
  private data: UniiFile = { chats: {} }
  private readonly memories = new Map<string, Promise<UniiMemory>>()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: UniiDeps) {}

  async initialize() {
    try {
      const parsed = JSON.parse(await readFile(this.deps.filePath, "utf8")) as Partial<UniiFile>
      this.data = { chats: parsed.chats ?? {} }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }

  private async save() {
    await mkdir(path.dirname(this.deps.filePath), { recursive: true })
    const tmp = `${this.deps.filePath}.tmp`
    await writeFile(tmp, JSON.stringify(this.data, null, 2))
    await rename(tmp, this.deps.filePath)
  }

  private projectOf(chatId: string) {
    return Object.entries(this.data.chats).find(([, entry]) => entry.chatId === chatId)?.[0]
  }

  /** Every project's UniiChat. */
  chatIds() {
    return Object.values(this.data.chats).map((entry) => entry.chatId)
  }

  isUnii(chatId: string) {
    return this.projectOf(chatId) !== undefined
  }

  /**
   * The project's UniiChat, made the first time it is asked for. `adopt`
   * names a chat that already exists and should become it (its whole
   * transcript then goes into the memory); it is used only when the project
   * has no UniiChat yet. `title` is what a new chat is called.
   */
  ensureChat(projectId: string, options?: { title?: string; adopt?: string }) {
    return this.serialize(async () => {
      const project = this.deps.store.getProject(projectId)
      if (!project || project.deletedAt || project.kind) throw new Error("Project not found")
      const existing = this.data.chats[projectId]
      const chat = existing ? this.deps.store.getChat(existing.chatId) : null
      if (existing && chat && !chat.deletedAt) return existing.chatId
      const adopted = options?.adopt ? this.deps.store.getChat(options.adopt) : null
      let chatId: string
      if (options?.adopt && adopted && !adopted.deletedAt) {
        chatId = options.adopt
      } else {
        chatId = (await this.deps.chatCommands.create(projectId)).result.chatId
        await this.deps.store.renameChat(chatId, options?.title ?? UNII_CHAT_TITLE)
      }
      // A replacement chat starts a new memory: the old log belongs to the old chat's history.
      this.memories.delete(`${projectId}:${existing?.chatId}`)
      this.data.chats[projectId] = { chatId, ingested: 0 }
      await this.save()
      this.deps.onChange?.(projectId)
      return chatId
    })
  }

  private memory(projectId: string, chatId: string) {
    const key = `${projectId}:${chatId}`
    let memory = this.memories.get(key)
    if (!memory) {
      const created = new UniiMemory({
        dir: path.join(this.deps.dir, projectId, chatId),
        summarize: this.deps.summarize,
        onError: this.deps.onError,
      })
      memory = created.initialize().then(() => created)
      this.memories.set(key, memory)
    }
    return memory
  }

  /** Writes what the transcript gained since the last time into the memory's log. */
  ingest(chatId: string) {
    return this.serialize(async () => {
      const projectId = this.projectOf(chatId)
      if (!projectId) return
      const entry = this.data.chats[projectId]!
      const all = this.deps.store.getMessages(chatId)
      if (all.length <= entry.ingested) return
      const memory = await this.memory(projectId, chatId)
      for (const message of entriesToMessages(all.slice(entry.ingested))) await memory.append(message.kind, message.text)
      entry.ingested = all.length
      await this.save()
    })
  }

  /** What a turn is handed in place of the chat's history: the instructions and the view. */
  async prepareTurn(chatId: string, now = new Date()) {
    const projectId = this.projectOf(chatId)
    if (!projectId) return null
    await this.ingest(chatId)
    const memory = await this.memory(projectId, chatId)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      memory.whenIdle(),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, this.deps.readyTimeoutMs ?? READY_TIMEOUT_MS) }),
    ])
    clearTimeout(timer)
    return `${UNII_INSTRUCTIONS}\n\n${memory.render()}\n\nNow: ${now.toISOString()}`
  }

  async handleChatSettled(chatId: string) {
    if (this.isUnii(chatId)) await this.ingest(chatId)
  }

  async zoom(chatId: string, id: number, n: number) {
    const projectId = this.projectOf(chatId)
    if (!projectId) throw new Error("zoom is for UniiChat.")
    return (await this.memory(projectId, chatId)).zoom(id, n)
  }

  async date(chatId: string, id: number) {
    const projectId = this.projectOf(chatId)
    if (!projectId) throw new Error("date is for UniiChat.")
    return (await this.memory(projectId, chatId)).date(id)
  }

  async dispose() {
    await Promise.allSettled([...this.memories.values()].map(async (memory) => (await memory).close()))
  }
}
