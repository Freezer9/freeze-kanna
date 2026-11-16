import { appendFile, mkdir, readdir, readFile, rename, truncate, writeFile } from "node:fs/promises"
import path from "node:path"

/**
 * UniiChat's memory: one chat that never ends, whose context stays the same
 * size. Every message is kept in full in an append-only log. A tree of ever
 * shorter summaries is built over it in the background, and each turn sees a
 * "view" of that tree that covers the whole history in a fixed budget; any
 * line of it can be opened (`zoom`) down to the message. After
 * https://gist.github.com/VictorTaelin/91837951a5ce5b38f341ec1ba1df6449.
 *
 * - Leaf `(0, i)` is message `i`, at most `NODE_BYTES`. Node `(l, i)` merges
 *   `(l-1, 2i)` and `(l-1, 2i+1)`, so it covers `2^l` messages starting at
 *   `i * 2^l`; it is named `first+count`. A node is built once, never again.
 * - The view is a list of nodes, oldest first, that together cover every
 *   message. It only ever gains lines at its end between compactions, so what
 *   a model has cached of it stays valid. When it passes `VIEW_HIGH_BYTES`,
 *   one batch merges the pairs that are most "due" until it is back under
 *   `VIEW_LOW_BYTES`.
 * - A pair is due in proportion to how long ago its last message was, measured
 *   in its own size: `(total - last) / 2^level`. Recent history stays fine,
 *   old history gets coarse.
 *
 * The summaries come from `summarize`, which this file knows nothing about.
 * One that keeps failing is replaced by plain truncation, so memory degrades
 * rather than stops.
 */

export const NODE_BYTES = 512
export const VIEW_HIGH_BYTES = 128 * 1024
export const VIEW_LOW_BYTES = 64 * 1024
/** A message longer than this is stored as several, so none is too large to read back whole. */
export const MESSAGE_CHARS = 30_000
export const MAX_CONCURRENT_BUILDS = 8
const MAX_BUILD_ATTEMPTS = 3

export type UniiMessageKind = "user" | "unii" | "tool" | "echo" | "work" | "note"

export interface UniiMessage {
  i: number
  kind: UniiMessageKind
  text: string
  size: number
  date: string
}

export type NodeKey = readonly [level: number, index: number]

/** What a summary is asked to cover. `text` is what to compress; each half of a merge is a line of the view. */
export type SummaryTask =
  | { type: "leaf"; id: number; kind: UniiMessageKind; text: string }
  | { type: "merge"; a: { id: number; n: number; text: string }; b: { id: number; n: number; text: string } }

export type Summarize = (task: SummaryTask) => Promise<string>

export interface UniiMemoryOptions {
  dir: string
  summarize: Summarize
  now?: () => number
  onError?: (message: string) => void
  /** Runs when the view gains or loses lines. */
  onViewChange?: () => void
  /** How long before a summary that failed is tried again. */
  retryMs?: number
}

const keyOf = (level: number, index: number) => `${level},${index}`
const byteLength = (text: string) => Buffer.byteLength(text)

/** The longest prefix of `text` within `bytes`, never cutting a character in two. */
export function truncateBytes(text: string, bytes: number) {
  if (byteLength(text) <= bytes) return text
  let end = Math.min(text.length, bytes)
  while (end > 0 && byteLength(text.slice(0, end)) > bytes) end -= 1
  return text.slice(0, end)
}

/** Tool output is clipped to its head and tail, the middle being the part least likely to be read again. */
export function clipToolOutput(text: string, chars = MESSAGE_CHARS) {
  if (text.length <= chars) return text
  const half = Math.floor((chars - 40) / 2)
  return `${text.slice(0, half)}\n[... ${text.length - half * 2} characters clipped ...]\n${text.slice(text.length - half)}`
}

function splitText(text: string): string[] {
  if (text.length <= MESSAGE_CHARS) return [text]
  const parts: string[] = []
  for (let at = 0; at < text.length; at += MESSAGE_CHARS) parts.push(text.slice(at, at + MESSAGE_CHARS))
  return parts
}

interface MessageLocation { file: string; offset: number; length: number }

export class UniiMemory {
  private readonly logDir: string
  private readonly nodesPath: string
  private readonly viewPath: string
  private readonly now: () => number
  private locations: MessageLocation[] = []
  /** Built nodes' text by `level,index`. */
  private nodes = new Map<string, string>()
  private view: Array<[number, number]> = []
  private viewBytes = 0
  /** The next message to enter the view; messages enter in order, once their leaf is built. */
  private nextForView = 0
  private building = new Set<string>()
  /** Nodes that can be built now, oldest and lowest first, and the keys in it. */
  private queue: Array<{ level: number; index: number }> = []
  private queued = new Set<string>()
  private fileSizes = new Map<string, number>()
  /** Summaries that failed and are waiting to be tried again. */
  private retrying = 0
  private failures = new Map<string, number>()
  private tail: Promise<unknown> = Promise.resolve()
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private idle: Array<() => void> = []

  constructor(private readonly options: UniiMemoryOptions) {
    this.logDir = path.join(options.dir, "log")
    this.nodesPath = path.join(options.dir, "nodes.jsonl")
    this.viewPath = path.join(options.dir, "view.json")
    this.now = options.now ?? Date.now
  }

  get messageCount() {
    return this.locations.length
  }

  // ── Load ───────────────────────────────────────────────────────────────

  async initialize() {
    await mkdir(this.logDir, { recursive: true })
    const files = (await readdir(this.logDir)).filter((name) => name.endsWith(".jsonl")).sort()
    for (const name of files) {
      const file = path.join(this.logDir, name)
      const bytes = Buffer.from(await readFile(file))
      let offset = 0
      while (offset < bytes.length) {
        const newline = bytes.indexOf(0x0a, offset)
        if (newline === -1) {
          // A write cut short: the message was never acknowledged, and the next must not land after it.
          await truncate(file, offset)
          break
        }
        const message = JSON.parse(bytes.subarray(offset, newline).toString("utf8")) as UniiMessage
        if (message.i !== this.locations.length) throw new Error(`UniiChat log is out of order at message ${message.i} in ${name}`)
        this.locations.push({ file, offset, length: newline - offset })
        offset = newline + 1
      }
      this.fileSizes.set(file, offset)
    }
    try {
      for (const line of (await readFile(this.nodesPath, "utf8")).split("\n")) {
        if (!line) continue
        const { l, i, text } = JSON.parse(line) as { l: number; i: number; text: string }
        this.nodes.set(keyOf(l, i), text)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    try {
      const saved = JSON.parse(await readFile(this.viewPath, "utf8")) as { view: Array<[number, number]> }
      this.view = saved.view.filter(([l, i]) => this.nodes.has(keyOf(l, i)))
      if (this.view.length !== saved.view.length) this.view = []
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    this.nextForView = this.coveredMessages()
    this.viewBytes = this.view.reduce((sum, [l, i]) => sum + this.lineBytes(l, i), 0)
    // Whatever was logged or half-built when it last stopped is built now.
    for (let i = 0; i < this.locations.length; i += 1) this.enqueue(0, i)
    for (const key of this.nodes.keys()) {
      const [level, index] = key.split(",").map(Number) as [number, number]
      this.enqueueParent(level, index)
    }
    this.advanceView()
    this.scheduleBuilds()
  }

  private coveredMessages() {
    const last = this.view[this.view.length - 1]
    return last ? (last[1] + 1) * 2 ** last[0] : 0
  }

  // ── Writing ────────────────────────────────────────────────────────────

  /** Adds a message to the log, split when long. Returns once it is on disk; its summary follows on its own. */
  append(kind: UniiMessageKind, text: string): Promise<number[]> {
    return this.serialize(async () => {
      const ids: number[] = []
      const body = kind === "tool" || kind === "echo" ? clipToolOutput(text) : text
      for (const part of splitText(body)) {
        const date = new Date(this.now()).toISOString()
        const message: UniiMessage = { i: this.locations.length, kind, text: part, size: byteLength(part), date }
        const file = path.join(this.logDir, `${date.slice(0, 10)}.jsonl`)
        const line = `${JSON.stringify(message)}\n`
        const offset = this.fileSizes.get(file) ?? 0
        await appendFile(file, line)
        this.fileSizes.set(file, offset + byteLength(line))
        this.locations.push({ file, offset, length: byteLength(line) - 1 })
        ids.push(message.i)
        this.enqueue(0, message.i)
      }
      this.advanceView()
      this.scheduleBuilds()
      return ids
    })
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }

  // ── Reading ────────────────────────────────────────────────────────────

  async message(id: number): Promise<UniiMessage> {
    const location = this.locations[id]
    if (!location) throw new Error(`No message ${id}. The chat has ${this.locations.length}.`)
    return JSON.parse(await Bun.file(location.file).slice(location.offset, location.offset + location.length).text()) as UniiMessage
  }

  date(id: number) {
    return this.message(id).then((message) => message.date)
  }

  private lineText(level: number, index: number) {
    return `${index * 2 ** level}+${2 ** level}|${this.nodes.get(keyOf(level, index)) ?? ""}`
  }

  private lineBytes(level: number, index: number) {
    return byteLength(this.lineText(level, index)) + 1
  }

  /** The view as a model reads it. */
  render() {
    return `<chat>\n${this.view.map(([l, i]) => this.lineText(l, i)).join("\n")}${this.view.length ? "\n" : ""}</chat>`
  }

  get viewSize() {
    return this.viewBytes
  }

  /**
   * Opens a line into its two children, or with `n` of 1 returns the whole
   * message. `id` and `n` are the line's own name, `id+n`.
   */
  async zoom(id: number, n: number): Promise<string> {
    if (!Number.isInteger(id) || !Number.isInteger(n) || n < 1 || id < 0) throw new Error("zoom needs a line's id and n, as in id+n.")
    if (n === 1) {
      const message = await this.message(id)
      return `${message.kind}: ${message.text}`
    }
    const level = Math.log2(n)
    if (!Number.isInteger(level) || id % n !== 0) throw new Error(`${id}+${n} is not a line of the view.`)
    const index = id / n
    if (!this.nodes.has(keyOf(level, index))) throw new Error(`${id}+${n} is not summarized yet.`)
    return [this.lineText(level - 1, index * 2), this.lineText(level - 1, index * 2 + 1)].join("\n")
  }

  // ── Building ───────────────────────────────────────────────────────────

  /** Resolves when no summary is being built or waiting to be. */
  whenIdle(): Promise<void> {
    if (this.building.size === 0 && this.queue.length === 0 && this.retrying === 0) return Promise.resolve()
    return new Promise((resolve) => this.idle.push(resolve))
  }

  private notifyIdle() {
    if (this.building.size > 0 || this.queue.length > 0 || this.retrying > 0) return
    for (const resolve of this.idle.splice(0)) resolve()
  }

  private enqueue(level: number, index: number) {
    const key = keyOf(level, index)
    if (this.nodes.has(key) || this.building.has(key) || this.queued.has(key)) return
    this.queued.add(key)
    this.queue.push({ level, index })
  }

  /** Once both halves of a pair are built, their parent can be. */
  private enqueueParent(level: number, index: number) {
    const left = index - (index % 2)
    if (this.nodes.has(keyOf(level, left)) && this.nodes.has(keyOf(level, left + 1))) this.enqueue(level + 1, left / 2)
  }

  private scheduleBuilds() {
    if (this.closed) return
    // Lower levels first, then older: a message's own summary before any merge over it.
    this.queue.sort((a, b) => a.level - b.level || a.index - b.index)
    while (this.queue.length > 0 && this.building.size < MAX_CONCURRENT_BUILDS) {
      const { level, index } = this.queue.shift()!
      this.queued.delete(keyOf(level, index))
      void this.build(level, index)
    }
    this.notifyIdle()
  }

  private async build(level: number, index: number) {
    const key = keyOf(level, index)
    this.building.add(key)
    try {
      const text = level === 0 ? await this.summarizeLeaf(index) : await this.summarizeMerge(level, index)
      if (this.closed) return
      await this.storeNode(level, index, text)
      this.failures.delete(key)
    } catch (error) {
      const failures = (this.failures.get(key) ?? 0) + 1
      this.failures.set(key, failures)
      this.options.onError?.(`UniiChat could not summarize ${index * 2 ** level}+${2 ** level} (attempt ${failures}): ${error instanceof Error ? error.message : error}`)
      if (failures >= MAX_BUILD_ATTEMPTS) {
        await this.storeNode(level, index, await this.fallbackText(level, index)).catch(() => {})
      } else {
        this.retrying += 1
        setTimeout(() => {
          this.retrying -= 1
          if (this.closed) return
          this.enqueue(level, index)
          this.scheduleBuilds()
        }, this.options.retryMs ?? 2_000)
      }
    } finally {
      this.building.delete(key)
      if (!this.closed) {
        this.advanceView()
        this.scheduleBuilds()
      }
    }
  }

  private clamp(text: string) {
    return truncateBytes(text.replace(/\s+/g, " ").trim(), NODE_BYTES)
  }

  private async summarizeLeaf(i: number) {
    const message = await this.message(i)
    // Short enough already: used as it is, with no model call.
    if (message.size <= NODE_BYTES) return message.text
    return this.clamp(await this.options.summarize({ type: "leaf", id: i, kind: message.kind, text: message.text }))
  }

  private async summarizeMerge(level: number, index: number) {
    const half = 2 ** (level - 1)
    const [left, right] = [index * 2, index * 2 + 1]
    return this.clamp(await this.options.summarize({
      type: "merge",
      a: { id: left * half, n: half, text: this.nodes.get(keyOf(level - 1, left))! },
      b: { id: right * half, n: half, text: this.nodes.get(keyOf(level - 1, right))! },
    }))
  }

  private async fallbackText(level: number, index: number) {
    if (level === 0) return this.clamp((await this.message(index)).text)
    const half = NODE_BYTES / 2 - 8
    const [left, right] = [this.nodes.get(keyOf(level - 1, index * 2)) ?? "", this.nodes.get(keyOf(level - 1, index * 2 + 1)) ?? ""]
    return this.clamp(`${truncateBytes(left, half)} | ${truncateBytes(right, half)}`)
  }

  private async storeNode(level: number, index: number, text: string) {
    this.nodes.set(keyOf(level, index), text)
    this.enqueueParent(level, index)
    await appendFile(this.nodesPath, `${JSON.stringify({ l: level, i: index, text })}\n`)
  }

  // ── View ───────────────────────────────────────────────────────────────

  /** Messages enter the view in order, so one whose leaf is not built yet holds back those after it. */
  private advanceView() {
    let changed = false
    while (this.nextForView < this.locations.length && this.nodes.has(keyOf(0, this.nextForView))) {
      this.view.push([0, this.nextForView])
      this.viewBytes += this.lineBytes(0, this.nextForView)
      this.nextForView += 1
      changed = true
    }
    if (this.viewBytes > VIEW_HIGH_BYTES) {
      this.compactView()
      changed = true
    }
    if (changed) {
      this.options.onViewChange?.()
      this.scheduleSave()
    }
  }

  /** One batch: merge the most due pairs, whose merged node exists, until the view is small enough. */
  private compactView() {
    const total = this.locations.length
    while (this.viewBytes > VIEW_LOW_BYTES) {
      let best: { at: number; due: number } | null = null
      for (let at = 0; at + 1 < this.view.length; at += 1) {
        const [level, index] = this.view[at]!
        const [nextLevel, nextIndex] = this.view[at + 1]!
        if (level !== nextLevel || index % 2 !== 0 || nextIndex !== index + 1) continue
        if (!this.nodes.has(keyOf(level + 1, index / 2))) continue
        // Measured from the pair's last message, not its first, or old lines would be rewritten over and over.
        const last = (nextIndex + 1) * 2 ** level - 1
        const due = (total - last) / 2 ** level
        if (!best || due > best.due) best = { at, due }
      }
      if (!best) return
      const [level, index] = this.view[best.at]!
      const before = this.lineBytes(level, index) + this.lineBytes(level, index + 1)
      this.view.splice(best.at, 2, [level + 1, index / 2])
      this.viewBytes += this.lineBytes(level + 1, index / 2) - before
    }
  }

  private scheduleSave() {
    if (this.saveTimer || this.closed) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save().catch((error) => this.options.onError?.(`UniiChat could not save its view: ${error instanceof Error ? error.message : error}`))
    }, 250)
  }

  async save() {
    const tmp = `${this.viewPath}.tmp`
    await writeFile(tmp, JSON.stringify({ view: this.view }))
    await rename(tmp, this.viewPath)
  }

  async close() {
    this.closed = true
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    await this.tail
    await this.save()
  }
}
