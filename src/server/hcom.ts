import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { HcomStatus } from "../shared/types"
import { resolveCommandPath } from "./process-utils"

/**
 * The bridge between experts and hcom (github.com/aannoo/hcom), which lets
 * agents in different terminals message each other through a local database.
 *
 * hcom delivers into a Claude session with hooks, and those load only for a
 * session it launched itself (`hcom claude`). Kanna runs Claude through the
 * Agent SDK, so an expert joins as an "adhoc" instance instead (`hcom start
 * --as <name>`): it can send and be addressed, but nothing is injected into
 * it. This bridge does the delivering. Each expert has one `hcom listen`
 * running on its behalf; a message it prints is sent into the expert's chat.
 * Unread messages stay in hcom's database, so one that arrives while Kanna is
 * down is delivered at the next start.
 *
 * Each project has its own hcom database (`HCOM_DIR`), so projects never see
 * each other's agents. Without the `hcom` binary the bridge does nothing and
 * the experts use the chat tools alone. Kanna never installs hcom.
 */

export const HCOM_INSTALL_COMMAND = "brew install aannoo/hcom/hcom   # or: uv tool install hcom"

/** One `hcom` invocation, however it is run. */
export interface HcomProcess {
  stdout: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(): void
}

export type HcomSpawn = (binary: string, args: string[], env: Record<string, string>) => HcomProcess

const defaultSpawn: HcomSpawn = (binary, args, env) => {
  const child = Bun.spawn([binary, ...args], {
    env: { ...process.env, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  })
  return { stdout: child.stdout, exited: child.exited, kill: () => child.kill() }
}

export interface HcomInboundMessage {
  from: string
  text: string
  intent?: string
  thread?: string
}

export interface HcomBridgeDeps {
  dataDir: string
  /** Delivers an hcom message into the chat of the expert it is for. */
  deliver: (chatId: string, message: HcomInboundMessage) => Promise<void>
  onError: (message: string) => void
  /** Where the binary is. Tests point it at a stand-in. */
  resolveBinary?: () => string | null
  spawn?: HcomSpawn
  /** Pause before a listener that ended without a message starts again. */
  retryDelayMs?: number
}

interface Listener {
  name: string
  chatId: string
  stopped: boolean
  process: HcomProcess | null
}

async function* lines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ""
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf("\n")
    while (newline !== -1) {
      yield buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf("\n")
    }
  }
  if (buffer.trim()) yield buffer
}

async function collect(process: HcomProcess) {
  let stdout = ""
  for await (const line of lines(process.stdout)) stdout += `${line}\n`
  return { code: await process.exited, stdout }
}

/** One `hcom listen --json` line, or null for anything else it prints (banners, timeouts). */
export function parseListenLine(line: string): HcomInboundMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object") return null
  const { from, text, intent, thread } = parsed as Record<string, unknown>
  if (typeof from !== "string" || typeof text !== "string" || !text) return null
  return {
    from,
    text,
    ...(typeof intent === "string" && intent ? { intent } : {}),
    ...(typeof thread === "string" && thread ? { thread } : {}),
  }
}

export class HcomBridge {
  private readonly listeners = new Map<string, Listener>()
  private readonly spawn: HcomSpawn
  private readonly resolveBinary: () => string | null
  private readonly retryDelayMs: number
  private version: string | undefined
  private closed = false

  constructor(private readonly deps: HcomBridgeDeps) {
    this.spawn = deps.spawn ?? defaultSpawn
    this.resolveBinary = deps.resolveBinary ?? (() => resolveCommandPath("hcom"))
    this.retryDelayMs = deps.retryDelayMs ?? 2_000
  }

  /** Cheap enough to call per snapshot: a path lookup, and the version once. */
  status(): HcomStatus {
    const binary = this.resolveBinary()
    if (!binary) return { available: false, installCommand: HCOM_INSTALL_COMMAND }
    if (this.version === undefined) {
      this.version = ""
      void collect(this.spawn(binary, ["--version"], {})).then(({ stdout }) => {
        this.version = stdout.trim().split("\n")[0] ?? ""
      }).catch(() => {})
    }
    return { available: true, ...(this.version ? { version: this.version } : {}), installCommand: HCOM_INSTALL_COMMAND }
  }

  private env(projectId: string) {
    return { HCOM_DIR: path.join(this.deps.dataDir, "hcom", projectId) }
  }

  /**
   * Brings a project's listeners in line with the chats that can be reached:
   * a new one is registered and listened for, a gone one is stopped and
   * removed from hcom.
   */
  async sync(projectId: string, targets: ReadonlyArray<{ name: string; chatId: string }>) {
    const binary = this.resolveBinary()
    if (!binary || this.closed) return
    const wanted = new Map(targets.map((target) => [target.name, target]))
    const prefix = `${projectId}:`
    for (const [key, listener] of this.listeners) {
      if (!key.startsWith(prefix)) continue
      const target = wanted.get(listener.name)
      if (target && target.chatId === listener.chatId) continue
      listener.stopped = true
      listener.process?.kill()
      this.listeners.delete(key)
      if (!target) void collect(this.spawn(binary, ["stop", listener.name], this.env(projectId))).catch(() => {})
    }
    await mkdir(this.env(projectId).HCOM_DIR, { recursive: true })
    for (const target of wanted.values()) {
      const key = `${prefix}${target.name}`
      if (this.listeners.has(key)) continue
      const listener: Listener = { name: target.name, chatId: target.chatId, stopped: false, process: null }
      this.listeners.set(key, listener)
      void this.run(binary, projectId, listener)
    }
  }

  private async run(binary: string, projectId: string, listener: Listener) {
    const env = this.env(projectId)
    try {
      const started = await collect(this.spawn(binary, ["start", "--as", listener.name], env))
      if (started.code !== 0) throw new Error(`hcom start --as ${listener.name} exited ${started.code}`)
    } catch (error) {
      this.deps.onError(`hcom: could not register ${listener.name}: ${error instanceof Error ? error.message : error}`)
      this.listeners.delete(`${projectId}:${listener.name}`)
      return
    }
    while (!listener.stopped && !this.closed) {
      const began = Date.now()
      try {
        listener.process = this.spawn(binary, ["listen", "--name", listener.name, "--json", "--timeout", "3600"], env)
        for await (const line of lines(listener.process.stdout)) {
          const message = parseListenLine(line)
          if (!message) continue
          await this.deps.deliver(listener.chatId, message).catch((error) => {
            this.deps.onError(`hcom: could not deliver to ${listener.name}: ${error instanceof Error ? error.message : error}`)
          })
        }
        await listener.process.exited
      } catch (error) {
        if (!listener.stopped) this.deps.onError(`hcom: listener for ${listener.name} failed: ${error instanceof Error ? error.message : error}`)
      }
      // A listener that returned at once is failing; one that waited out its timeout just starts again.
      if (!listener.stopped && Date.now() - began < 1_000) await Bun.sleep(this.retryDelayMs)
    }
  }

  async send(projectId: string, message: { from: string; to: string; text: string; intent?: string; thread?: string }) {
    const binary = this.resolveBinary()
    if (!binary) throw new Error("hcom is not installed.")
    const args = [
      "send", "--name", message.from,
      ...(message.intent ? ["--intent", message.intent] : []),
      ...(message.thread ? ["--thread", message.thread] : []),
      `@${message.to}`, "--", message.text,
    ]
    await mkdir(this.env(projectId).HCOM_DIR, { recursive: true })
    const result = await collect(this.spawn(binary, args, this.env(projectId)))
    if (result.code !== 0) {
      throw new Error(`hcom could not send to ${message.to}. Check the name with list_experts; it must be an expert or head.`)
    }
  }

  close() {
    this.closed = true
    for (const listener of this.listeners.values()) {
      listener.stopped = true
      listener.process?.kill()
    }
    this.listeners.clear()
  }
}
