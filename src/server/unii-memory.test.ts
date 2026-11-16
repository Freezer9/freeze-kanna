import { afterEach, describe, expect, test } from "bun:test"
import { appendFile, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { clipToolOutput, MESSAGE_CHARS, NODE_BYTES, truncateBytes, UniiMemory, VIEW_HIGH_BYTES, type SummaryTask } from "./unii-memory"

const tempDirs: string[] = []
const open: UniiMemory[] = []

afterEach(async () => {
  for (const memory of open.splice(0)) await memory.close().catch(() => {})
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const shortSummary = async (task: SummaryTask) => (task.type === "leaf" ? `L(${task.id}) ${task.text.slice(0, 40)}` : `${task.a.text.slice(0, 30)} + ${task.b.text.slice(0, 30)}`)

async function make(options?: { dir?: string; summarize?: (task: SummaryTask) => Promise<string>; retryMs?: number }) {
  const dir = options?.dir ?? await mkdtemp(path.join(tmpdir(), "kanna-unii-"))
  if (!options?.dir) tempDirs.push(dir)
  const calls: SummaryTask[] = []
  const errors: string[] = []
  const summarize = options?.summarize ?? shortSummary
  const memory = new UniiMemory({
    dir,
    summarize: async (task) => { calls.push(task); return summarize(task) },
    onError: (message) => errors.push(message),
    retryMs: options?.retryMs ?? 5,
  })
  await memory.initialize()
  open.push(memory)
  return { memory, calls, errors, dir }
}

describe("text helpers", () => {
  test("truncateBytes never splits a character", () => {
    expect(truncateBytes("héllo", 2)).toBe("h")
    expect(truncateBytes("日本語", 4)).toBe("日")
    expect(truncateBytes("abc", 10)).toBe("abc")
  })

  test("a long tool output keeps its head and tail", () => {
    const clipped = clipToolOutput(`HEAD${"x".repeat(100_000)}TAIL`)
    expect(clipped.length).toBeLessThanOrEqual(MESSAGE_CHARS + 20)
    expect(clipped.startsWith("HEAD")).toBe(true)
    expect(clipped.endsWith("TAIL")).toBe(true)
    expect(clipped).toContain("clipped")
  })
})

describe("log", () => {
  test("keeps every message in full, in order, and reads one back", async () => {
    const { memory } = await make()
    await memory.append("user", "hello")
    await memory.append("unii", "hi there")
    expect(memory.messageCount).toBe(2)
    expect(await memory.message(1)).toMatchObject({ i: 1, kind: "unii", text: "hi there", size: 8 })
    expect(await memory.zoom(0, 1)).toBe("user: hello")
    await expect(memory.message(2)).rejects.toThrow("No message 2")
  })

  test("a long message is stored as several, a long tool output is clipped to one", async () => {
    const { memory } = await make()
    const ids = await memory.append("user", "a".repeat(MESSAGE_CHARS * 2 + 5))
    expect(ids).toEqual([0, 1, 2])
    expect((await memory.message(2)).text).toBe("aaaaa")
    expect(await memory.append("tool", "z".repeat(200_000))).toHaveLength(1)
    expect((await memory.message(3)).text.length).toBeLessThanOrEqual(MESSAGE_CHARS + 20)
  })

  test("survives a restart, and drops a write that was cut short", async () => {
    const { memory, dir } = await make()
    await memory.append("user", "one")
    await memory.append("user", "two")
    await memory.whenIdle()
    await memory.close()
    const [file] = await readdir(path.join(dir, "log"))
    await appendFile(path.join(dir, "log", file!), '{"i":2,"kind":"user","tex')

    const again = await make({ dir })
    expect(again.memory.messageCount).toBe(2)
    await again.memory.append("user", "three")
    expect((await again.memory.message(2)).text).toBe("three")
    expect(again.memory.render()).toContain("0+1|one")
  })
})

describe("tree and view", () => {
  test("a short message is its own summary, with no model call", async () => {
    const { memory, calls } = await make()
    await memory.append("user", "short")
    await memory.whenIdle()
    expect(calls).toEqual([])
    expect(memory.render()).toBe("<chat>\n0+1|short\n</chat>")
  })

  test("a long message is summarized, within the node size", async () => {
    const { memory, calls } = await make({ summarize: async () => "x".repeat(2000) })
    await memory.append("user", "q".repeat(NODE_BYTES + 1))
    await memory.whenIdle()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ type: "leaf", id: 0, kind: "user" })
    expect(memory.render()).toBe(`<chat>\n0+1|${"x".repeat(NODE_BYTES)}\n</chat>`)
  })

  test("two built halves are merged into their parent, which zoom opens again", async () => {
    const { memory, calls } = await make()
    for (const text of ["a", "b", "c", "d"]) await memory.append("user", text)
    await memory.whenIdle()
    const merges = calls.filter((call) => call.type === "merge")
    expect(merges).toHaveLength(3)
    expect(merges.find((call) => call.type === "merge" && call.a.id === 0 && call.a.n === 2)).toMatchObject({ b: { id: 2, n: 2 } })
    expect(await memory.zoom(0, 4)).toBe("0+2|a + b\n2+2|c + d")
    expect(await memory.zoom(0, 2)).toBe("0+1|a\n1+1|b")
  })

  test("zoom refuses what is not a line of the tree", async () => {
    const { memory } = await make()
    for (const text of ["a", "b", "c"]) await memory.append("user", text)
    await memory.whenIdle()
    await expect(memory.zoom(1, 2)).rejects.toThrow("not a line")
    await expect(memory.zoom(0, 3)).rejects.toThrow("not a line")
    await expect(memory.zoom(0, 4)).rejects.toThrow("not summarized yet")
  })

  test("a message whose summary is slow holds back the ones after it", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const { memory } = await make({ summarize: async () => { await gate; return "slow" } })
    await memory.append("user", "q".repeat(NODE_BYTES + 1))
    await memory.append("user", "fast")
    await Bun.sleep(20)
    expect(memory.render()).toBe("<chat>\n</chat>")
    release()
    await memory.whenIdle()
    expect(memory.render()).toBe("<chat>\n0+1|slow\n1+1|fast\n</chat>")
  })

  test("a summary that keeps failing is replaced by truncation", async () => {
    const { memory, errors } = await make({ summarize: async () => { throw new Error("no model") } })
    await memory.append("user", `${"q".repeat(NODE_BYTES)}END`)
    await memory.whenIdle()
    expect(errors).toHaveLength(3)
    expect(memory.render()).toContain(`0+1|${"q".repeat(NODE_BYTES)}\n`)
  })

  test("the view and its nodes come back after a restart, without new model calls", async () => {
    const first = await make()
    for (const text of ["a", "b", "c", "d"]) await first.memory.append("user", text)
    await first.memory.whenIdle()
    const rendered = first.memory.render()
    await first.memory.close()

    const again = await make({ dir: first.dir })
    expect(again.memory.render()).toBe(rendered)
    await again.memory.whenIdle()
    expect(again.calls).toEqual([])
  })
})

describe("compaction", () => {
  test("a view past its limit is merged back under it, coarse where old and fine where new", async () => {
    const line = "m".repeat(NODE_BYTES - 40)
    const { memory } = await make({ summarize: async (task) => (task.type === "leaf" ? line : "s".repeat(60)) })
    const count = Math.ceil(VIEW_HIGH_BYTES / (NODE_BYTES - 20)) + 40
    for (let i = 0; i < count; i += 1) await memory.append("user", `${i} ${line}`.slice(0, NODE_BYTES))
    await memory.whenIdle()

    expect(memory.viewSize).toBeLessThanOrEqual(VIEW_HIGH_BYTES)
    const lines = memory.render().split("\n").slice(1, -1).map((entry) => entry.split("|")[0]!.split("+").map(Number) as [number, number])
    // The lines tile the whole history, in order, each starting where the last ended.
    let expected = 0
    for (const [first, size] of lines) {
      expect(first).toBe(expected)
      expected += size
    }
    expect(expected).toBe(count)
    // The oldest line covers more than the newest.
    expect(lines[0]![1]).toBeGreaterThan(lines[lines.length - 1]![1])
    expect(lines[lines.length - 1]![1]).toBe(1)
  }, 30_000)
})
