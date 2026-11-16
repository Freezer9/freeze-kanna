import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { TranscriptEntry } from "../shared/types"
import { ExpertService } from "./experts"
import { entriesToMessages, UNII_CHAT_TITLE, UNII_INSTRUCTIONS, UniiService } from "./unii"

let dir: string
let projects: Map<string, { id: string; kind?: string; deletedAt?: number }>
let chats: Map<string, { id: string; deletedAt?: number; title: string }>
let transcripts: Map<string, TranscriptEntry[]>
let errors: string[]
let service: UniiService

const entry = (fields: Record<string, unknown>) => ({ _id: crypto.randomUUID(), createdAt: 1, ...fields }) as unknown as TranscriptEntry

function make() {
  return new UniiService({
    filePath: path.join(dir, "unii.json"),
    dir: path.join(dir, "unii"),
    store: {
      getProject: (id) => projects.get(id),
      getChat: (id) => chats.get(id),
      async renameChat(id, title) { chats.get(id)!.title = title },
      getMessages: (id) => transcripts.get(id) ?? [],
    },
    chatCommands: {
      async create() {
        const chat = { id: `c${chats.size + 1}`, title: "" }
        chats.set(chat.id, chat)
        transcripts.set(chat.id, [])
        return { result: { chatId: chat.id } }
      },
    },
    summarize: async (task) => (task.type === "leaf" ? task.text.slice(0, 20) : `${task.a.text} + ${task.b.text}`),
    onError: (message) => errors.push(message),
  })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "kanna-unii-service-"))
  projects = new Map([["proj", { id: "proj" }]])
  chats = new Map()
  transcripts = new Map()
  errors = []
  service = make()
  await service.initialize()
})

afterEach(async () => {
  await service.dispose()
  await rm(dir, { recursive: true, force: true })
})

describe("entriesToMessages", () => {
  test("keeps words, calls and results, and leaves out thoughts, status and hidden entries", () => {
    const messages = entriesToMessages([
      entry({ kind: "system_init" }),
      entry({ kind: "user_prompt", content: "fix the login bug" }),
      entry({ kind: "status", status: "thinking" }),
      entry({ kind: "assistant_text", text: "On it." }),
      entry({ kind: "assistant_text", text: "secret", hidden: true }),
      entry({ kind: "tool_call", tool: { toolId: "t1", toolName: "Read", input: { file_path: "a.ts" } } }),
      entry({ kind: "tool_result", toolId: "t1", content: "file body" }),
      entry({ kind: "tool_result", toolId: "t2", content: "boom", isError: true }),
      entry({ kind: "result", subtype: "success", isError: false, durationMs: 1, result: "" }),
    ])
    expect(messages).toEqual([
      { kind: "user", text: "fix the login bug" },
      { kind: "unii", text: "On it." },
      { kind: "tool", text: 'Read {"file_path":"a.ts"}' },
      { kind: "echo", text: "file body" },
      { kind: "echo", text: "error: boom" },
    ])
  })

  test("what Kanna added for the agent is not the user's words, and another chat's message is work", () => {
    expect(entriesToMessages([
      entry({ kind: "user_prompt", content: "hello\n\n<system-message>steer notice</system-message>" }),
      entry({ kind: "user_prompt", content: "report from a sub-chat", source: { kind: "agent", chatId: "x" } }),
      entry({ kind: "user_prompt", content: "<system-message>only this</system-message>" }),
    ])).toEqual([
      { kind: "user", text: "hello" },
      { kind: "work", text: "report from a sub-chat" },
    ])
  })

  test("the memory's own tools are not written back into it", () => {
    expect(entriesToMessages([
      entry({ kind: "tool_call", tool: { toolId: "z", toolName: "mcp__kanna__zoom", input: { id: 0, n: 2 } } }),
      entry({ kind: "tool_result", toolId: "z", content: "0+1|a\n1+1|b" }),
      entry({ kind: "tool_call", tool: { toolId: "d", toolName: "date", input: { id: 0 } } }),
      entry({ kind: "tool_result", toolId: "d", content: "2026-01-01" }),
    ])).toEqual([])
  })
})

describe("UniiService", () => {
  test("one UniiChat per project, made once and found again", async () => {
    const first = await service.ensureChat("proj")
    expect(chats.get(first)?.title).toBe(UNII_CHAT_TITLE)
    expect(await service.ensureChat("proj")).toBe(first)
    expect(service.isUnii(first)).toBe(true)
    expect(service.isUnii("other")).toBe(false)
    const again = make()
    await again.initialize()
    expect(again.isUnii(first)).toBe(true)
  })

  test("is for an ordinary project only, and a deleted chat is replaced", async () => {
    projects.set("cow", { id: "cow", kind: "cowork" })
    await expect(service.ensureChat("cow")).rejects.toThrow("Project not found")
    const first = await service.ensureChat("proj")
    chats.get(first)!.deletedAt = 1
    expect(await service.ensureChat("proj")).not.toBe(first)
  })

  test("the turn's context is the instructions and the view of what came before", async () => {
    const chatId = await service.ensureChat("proj")
    transcripts.set(chatId, [
      entry({ kind: "user_prompt", content: "remember: the staging db is called quokka" }),
      entry({ kind: "assistant_text", text: "Noted." }),
    ])
    const context = await service.prepareTurn(chatId, new Date("2026-03-01T10:00:00Z"))
    expect(context).toContain(UNII_INSTRUCTIONS)
    expect(context).toContain("<chat>\n0+1|remember: the staging db is called quokka\n1+1|Noted.\n</chat>")
    expect(context).toContain("Now: 2026-03-01T10:00:00.000Z")
  })

  test("a message is written to the log once, however often the transcript is read", async () => {
    const chatId = await service.ensureChat("proj")
    transcripts.set(chatId, [entry({ kind: "user_prompt", content: "one" })])
    await service.prepareTurn(chatId)
    await service.handleChatSettled(chatId)
    transcripts.get(chatId)!.push(entry({ kind: "assistant_text", text: "two" }))
    await service.handleChatSettled(chatId)
    const context = await service.prepareTurn(chatId)
    expect(context!.match(/\|one/g)).toHaveLength(1)
    expect(context).toContain("1+1|two")
  })

  test("zoom opens a line and date tells when, for the chat's own memory", async () => {
    const chatId = await service.ensureChat("proj")
    transcripts.set(chatId, [entry({ kind: "user_prompt", content: "a" }), entry({ kind: "assistant_text", text: "b" })])
    await service.prepareTurn(chatId)
    expect(await service.zoom(chatId, 0, 2)).toBe("0+1|a\n1+1|b")
    expect(await service.zoom(chatId, 1, 1)).toBe("unii: b")
    expect(await service.date(chatId, 0)).toMatch(/^\d{4}-\d\d-\d\dT/)
    await expect(service.zoom("not-unii", 0, 1)).rejects.toThrow("UniiChat")
  })

  test("a chat that is not a UniiChat gets no context", async () => {
    expect(await service.prepareTurn("plain")).toBeNull()
  })

  test("the memory and the count of what is in it survive a restart", async () => {
    const chatId = await service.ensureChat("proj")
    transcripts.set(chatId, [entry({ kind: "user_prompt", content: "before restart" })])
    await service.prepareTurn(chatId)
    await service.dispose()

    service = make()
    await service.initialize()
    transcripts.get(chatId)!.push(entry({ kind: "assistant_text", text: "after restart" }))
    const context = await service.prepareTurn(chatId)
    expect(context).toContain("0+1|before restart\n1+1|after restart")
    expect(errors).toEqual([])
  })

  test("a chat can be adopted as the UniiChat, and a new one takes the title it is given", async () => {
    chats.set("old", { id: "old", title: "Head of Product" })
    transcripts.set("old", [entry({ kind: "user_prompt", content: "from before" })])
    expect(await service.ensureChat("proj", { adopt: "old" })).toBe("old")
    expect(service.isUnii("old")).toBe(true)
    expect(await service.prepareTurn("old")).toContain("0+1|from before")

    projects.set("other", { id: "other" })
    const fresh = await service.ensureChat("other", { title: "Head of Product" })
    expect(chats.get(fresh)?.title).toBe("Head of Product")
  })

  test("an adopted chat is passed over once the project has a UniiChat", async () => {
    const first = await service.ensureChat("proj")
    chats.set("old", { id: "old", title: "x" })
    expect(await service.ensureChat("proj", { adopt: "old" })).toBe(first)
  })
})

describe("Head of Product as the UniiChat", () => {
  function experts() {
    return new ExpertService({
      filePath: path.join(dir, "experts.json"),
      root: path.join(dir, "experts"),
      store: {
        getProject: (id) => (projects.get(id) ? { id, localPath: "/x", ...projects.get(id) } : undefined),
        getChat: (id) => chats.get(id) as never,
        async openProject() { return { id: "x" } },
        async removeProject() {},
        async renameChat(id, title) { chats.get(id)!.title = title },
      },
      chatCommands: { create: async () => { throw new Error("the Head must come from the UniiChat") } },
      uniiChat: (projectId, options) => service.ensureChat(projectId, options),
      onChange: () => {},
    })
  }

  test("the Head's chat is the project's UniiChat, whichever is asked for first", async () => {
    const team = experts()
    const head = await team.ensureHead("proj")
    expect(service.isUnii(head)).toBe(true)
    expect(chats.get(head)?.title).toBe("Head of Product")
    expect(await service.ensureChat("proj")).toBe(head)
    expect(team.headProjectOf(head)).toBe("proj")

    projects.set("later", { id: "later" })
    const unii = await service.ensureChat("later")
    expect(await team.ensureHead("later")).toBe(unii)
    expect(chats.get(unii)?.title).toBe("Head of Product")
  })

  test("a Head made before it was a UniiChat becomes one, with its history", async () => {
    chats.set("legacy", { id: "legacy", title: "Head of Product" })
    transcripts.set("legacy", [entry({ kind: "user_prompt", content: "plan the billing work" })])
    // The old Head, recorded the way the first version did.
    await Bun.write(path.join(dir, "experts.json"), JSON.stringify({ experts: [], proposals: [], heads: { proj: "legacy" } }))
    const upgraded = new ExpertService({
      filePath: path.join(dir, "experts.json"), root: path.join(dir, "experts"),
      store: { getProject: (id) => (projects.get(id) ? { id, localPath: "/x" } : undefined), getChat: (id) => chats.get(id) as never, async openProject() { return { id: "x" } }, async removeProject() {}, async renameChat() {} },
      chatCommands: { create: async () => { throw new Error("unused") } },
      uniiChat: (projectId, options) => service.ensureChat(projectId, options),
      onChange: () => {},
    })
    await upgraded.initialize()

    expect(await upgraded.ensureHead("proj")).toBe("legacy")
    expect(service.isUnii("legacy")).toBe(true)
    expect(await service.prepareTurn("legacy")).toContain("plan the billing work")
  })
})
