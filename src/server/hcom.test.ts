import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { HcomBridge, parseListenLine, type HcomProcess } from "./hcom"

const tempDirs: string[] = []
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

interface Call { args: string[]; env: Record<string, string>; push: (line: string) => void; end: (code?: number) => void; killed: boolean }

/** A stand-in hcom: every call is recorded, and a test decides what it prints and when it ends. */
function fakeHcom(options?: { exit?: (args: string[]) => number | undefined }) {
  const calls: Call[] = []
  const spawn = (_binary: string, args: string[], env: Record<string, string>): HcomProcess => {
    const encoder = new TextEncoder()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let resolveExit!: (code: number) => void
    const stdout = new ReadableStream<Uint8Array>({ start: (c) => { controller = c } })
    const exited = new Promise<number>((resolve) => { resolveExit = resolve })
    let closed = false
    const call: Call = {
      args, env, killed: false,
      push: (line) => controller.enqueue(encoder.encode(`${line}\n`)),
      end: (code = 0) => { if (closed) return; closed = true; controller.close(); resolveExit(code) },
    }
    calls.push(call)
    const immediate = options?.exit?.(args)
    if (immediate !== undefined) queueMicrotask(() => call.end(immediate))
    return { stdout, exited, kill: () => { call.killed = true; call.end(143) } }
  }
  return { calls, spawn, named: (verb: string) => calls.filter((call) => call.args[0] === verb) }
}

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await Bun.sleep(5) }
  throw new Error("Condition did not become true")
}

async function setup(options?: { binary?: string | null; exit?: (args: string[]) => number | undefined }) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "kanna-hcom-"))
  tempDirs.push(dataDir)
  const fake = fakeHcom({ exit: (args) => (args[0] === "start" || args[0] === "stop" || args[0] === "send" ? 0 : options?.exit?.(args)) })
  const delivered: Array<{ chatId: string; message: unknown }> = []
  const errors: string[] = []
  const bridge = new HcomBridge({
    dataDir,
    spawn: fake.spawn,
    resolveBinary: () => (options?.binary === undefined ? "/bin/hcom" : options.binary),
    deliver: async (chatId, message) => { delivered.push({ chatId, message }) },
    onError: (message) => errors.push(message),
    retryDelayMs: 5,
  })
  return { bridge, fake, delivered, errors, dataDir }
}

describe("parseListenLine", () => {
  test("reads a message and its intent and thread", () => {
    expect(parseListenLine(JSON.stringify({ from: "luna", text: "hi", intent: "request", thread: "t1", event_id: 4 })))
      .toEqual({ from: "luna", text: "hi", intent: "request", thread: "t1" })
  })

  test("ignores banners, timeouts and anything without a sender and text", () => {
    expect(parseListenLine("[hcom:billing]")).toBeNull()
    expect(parseListenLine("[Timeout: no messages after 3600s]")).toBeNull()
    expect(parseListenLine(JSON.stringify({ from: "luna" }))).toBeNull()
    expect(parseListenLine("42")).toBeNull()
  })
})

describe("HcomBridge", () => {
  test("is a no-op without the binary, and says how to install it", async () => {
    const { bridge, fake } = await setup({ binary: null })
    expect(bridge.status()).toMatchObject({ available: false })
    expect(bridge.status().installCommand).toContain("hcom")
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }])
    expect(fake.calls).toEqual([])
  })

  test("registers each target, then listens for it, in its project's database", async () => {
    const { bridge, fake, dataDir } = await setup()
    await bridge.sync("proj", [{ name: "head", chatId: "c0" }, { name: "billing", chatId: "c1" }])
    await until(() => fake.named("listen").length === 2)

    expect(fake.named("start").map((call) => call.args)).toEqual([["start", "--as", "head"], ["start", "--as", "billing"]])
    const listen = fake.named("listen")[1]!
    expect(listen.args).toEqual(["listen", "--name", "billing", "--json", "--timeout", "3600"])
    expect(listen.env.HCOM_DIR).toBe(path.join(dataDir, "hcom", "proj"))
    bridge.close()
  })

  test("a message the listener prints reaches the chat it is for", async () => {
    const { bridge, fake, delivered } = await setup()
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }])
    await until(() => fake.named("listen").length === 1)

    fake.named("listen")[0]!.push("[hcom:billing]")
    fake.named("listen")[0]!.push(JSON.stringify({ from: "head", text: "review the invoice list", intent: "request" }))
    await until(() => delivered.length === 1)

    expect(delivered).toEqual([{ chatId: "c1", message: { from: "head", text: "review the invoice list", intent: "request" } }])
    bridge.close()
  })

  test("a listener that ends is started again", async () => {
    const { bridge, fake } = await setup()
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }])
    await until(() => fake.named("listen").length === 1)
    fake.named("listen")[0]!.end(0)
    await until(() => fake.named("listen").length === 2)
    bridge.close()
  })

  test("syncing again changes nothing for a target that is already listened for", async () => {
    const { bridge, fake } = await setup()
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }])
    await until(() => fake.named("listen").length === 1)
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }])
    await Bun.sleep(30)
    expect(fake.named("start")).toHaveLength(1)
    expect(fake.named("listen")).toHaveLength(1)
    bridge.close()
  })

  test("a target that is gone is stopped and removed from hcom", async () => {
    const { bridge, fake } = await setup()
    await bridge.sync("proj", [{ name: "billing", chatId: "c1" }, { name: "search", chatId: "c2" }])
    await until(() => fake.named("listen").length === 2)
    await bridge.sync("proj", [{ name: "search", chatId: "c2" }])

    expect(fake.named("listen")[0]!.killed).toBe(true)
    expect(fake.named("stop").map((call) => call.args)).toEqual([["stop", "billing"]])
    await Bun.sleep(30)
    expect(fake.named("listen")).toHaveLength(2)
    bridge.close()
  })

  test("projects do not share a database", async () => {
    const { bridge, fake } = await setup()
    await bridge.sync("a", [{ name: "billing", chatId: "c1" }])
    await bridge.sync("b", [{ name: "billing", chatId: "c2" }])
    await until(() => fake.named("listen").length === 2)
    expect(fake.named("listen").map((call) => path.basename(call.env.HCOM_DIR!))).toEqual(["a", "b"])
    bridge.close()
  })

  test("a registration that fails is reported and not listened for", async () => {
    const { bridge, fake, errors } = await setup({ exit: () => 0 })
    const failing = new HcomBridge({
      dataDir: await mkdtemp(path.join(tmpdir(), "kanna-hcom-")),
      spawn: (binary, args, env) => fakeHcom({ exit: () => 1 }).spawn(binary, args, env),
      resolveBinary: () => "/bin/hcom",
      deliver: async () => {},
      onError: (message) => errors.push(message),
    })
    await failing.sync("proj", [{ name: "billing", chatId: "c1" }])
    await until(() => errors.length === 1)
    expect(errors[0]).toContain("could not register billing")
    expect(fake.named("listen")).toEqual([])
    bridge.close()
    failing.close()
  })

  test("send runs hcom as the sender, with intent and thread, and the text after --", async () => {
    const { bridge, fake } = await setup()
    await bridge.send("proj", { from: "head", to: "billing", text: "-- is it done?", intent: "request", thread: "inv-1" })
    expect(fake.calls[0]!.args).toEqual(["send", "--name", "head", "--intent", "request", "--thread", "inv-1", "@billing", "--", "-- is it done?"])
  })

  test("a send hcom refuses is an error that names the problem", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "kanna-hcom-"))
    tempDirs.push(dataDir)
    const bridge = new HcomBridge({
      dataDir, spawn: fakeHcom({ exit: () => 1 }).spawn, resolveBinary: () => "/bin/hcom", deliver: async () => {}, onError: () => {},
    })
    await expect(bridge.send("proj", { from: "head", to: "nobody", text: "x" })).rejects.toThrow("could not send to nobody")
  })
})
