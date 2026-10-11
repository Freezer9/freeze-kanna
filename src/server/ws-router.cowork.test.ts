import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PROTOCOL_VERSION } from "../shared/types"
import { EventStore } from "./event-store"
import { createWsRouter } from "./ws-router"

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

class FakeWebSocket {
  readonly sent: Array<Record<string, unknown>> = []
  readonly data = { subscriptions: new Map(), protectedDraftChatIds: new Set<string>() }
  send(message: string) {
    this.sent.push(JSON.parse(message))
  }
}

async function setup() {
  const dataDir = await mkdtemp(path.join(tmpdir(), "kanna-cowork-router-"))
  const coworksRoot = await mkdtemp(path.join(tmpdir(), "kanna-cowork-root-"))
  tempDirs.push(dataDir, coworksRoot)
  const store = new EventStore(dataDir)
  await store.initialize()
  const router = createWsRouter({
    coworksRoot,
    store,
    diffStore: {} as never,
    worktreeProbe: { getStates: () => new Map(), getRepoLabels: () => new Map(), getProjectsWithoutRepo: () => new Set() },
    agent: { getActiveStatuses: () => new Map(), getDrainingChatIds: () => new Set(), orchestration: null } as never,
    terminals: { getSnapshot: () => null, onEvent: () => () => {} } as never,
    keybindings: { getSnapshot: () => ({ bindings: {}, warning: null, filePathDisplay: "" }), onChange: () => () => {} } as never,
    appSettings: { getSnapshot: () => ({}), write: async () => ({}), writePatch: async () => ({}), onChange: () => () => {} } as never,
    llmProvider: {} as never,
    refreshDiscovery: async () => [],
    getDiscoveredProjects: () => [],
    machineDisplayName: "Local Machine",
    updateManager: null,
  })
  const ws = new FakeWebSocket()
  router.handleOpen(ws as never)
  let next = 0
  async function command(body: Record<string, unknown>) {
    const id = `c${next++}`
    await router.handleMessage(ws as never, JSON.stringify({ v: PROTOCOL_VERSION, type: "command", id, command: body }))
    return ws.sent.find((message) => message.id === id && (message.type === "ack" || message.type === "error"))
  }
  return { store, command, coworksRoot }
}

async function exists(target: string) {
  return stat(target).then(() => true, () => false)
}

describe("cowork commands", () => {
  test("cowork.create makes the folder, a cowork project and its first chat in one step", async () => {
    const { store, command, coworksRoot } = await setup()

    const reply = await command({ type: "cowork.create", title: "Weekly report" })

    expect(reply?.type).toBe("ack")
    const { projectId, chatId } = reply?.result as { projectId: string; chatId: string }
    const project = store.getProject(projectId)
    expect(project?.kind).toBe("cowork")
    expect(project?.title).toBe("Weekly report")
    expect(path.dirname(project!.localPath)).toBe(coworksRoot)
    expect(store.getChat(chatId)?.projectId).toBe(projectId)
    expect(await exists(path.join(project!.localPath, "artifacts"))).toBe(true)
    expect(await exists(path.join(project!.localPath, "memory"))).toBe(true)
    expect(await readFile(path.join(project!.localPath, "CLAUDE.md"), "utf8")).toContain("# Cowork")
  })

  test("New Cowork reopens a cowork nobody has written in instead of making another folder", async () => {
    const { store, command, coworksRoot } = await setup()
    const first = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }
    const again = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }

    expect(again).toEqual(first)
    expect(await readdir(coworksRoot)).toHaveLength(1)
    expect(store.listProjects().filter((project) => project.kind === "cowork")).toHaveLength(1)
  })

  test("once the cowork has a message, New Cowork makes a new folder", async () => {
    const { store, command, coworksRoot } = await setup()
    const first = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }
    await store.appendMessage(first.chatId, { _id: "m1", createdAt: Date.now(), kind: "user_prompt", content: "hi" } as never)

    const second = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }

    expect(second.projectId).not.toBe(first.projectId)
    expect(store.getProject(second.projectId)?.localPath).not.toBe(store.getProject(first.projectId)?.localPath)
    expect(await readdir(coworksRoot)).toHaveLength(2)
  })

  test("an unused cowork whose chat was deleted gets a fresh chat in the same folder", async () => {
    const { store, command, coworksRoot } = await setup()
    const first = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }
    await store.deleteChat(first.chatId)

    const again = (await command({ type: "cowork.create" }))?.result as { projectId: string; chatId: string }

    expect(again.projectId).toBe(first.projectId)
    expect(again.chatId).not.toBe(first.chatId)
    expect(await readdir(coworksRoot)).toHaveLength(1)
  })

  test("an unused cowork whose folder is gone is not reused", async () => {
    const { store, command, coworksRoot } = await setup()
    const first = (await command({ type: "cowork.create" }))?.result as { projectId: string }
    await rm(store.getProject(first.projectId)!.localPath, { recursive: true })

    const second = (await command({ type: "cowork.create" }))?.result as { projectId: string }

    expect(second.projectId).not.toBe(first.projectId)
    expect(await readdir(coworksRoot)).toHaveLength(1)
  })

  test("cowork.delete hides the cowork and keeps its folder by default", async () => {
    const { store, command } = await setup()
    const { projectId } = (await command({ type: "cowork.create" }))?.result as { projectId: string }
    const dir = store.getProject(projectId)!.localPath

    const reply = await command({ type: "cowork.delete", projectId })

    expect(reply?.type).toBe("ack")
    expect(store.getProject(projectId)).toBeNull()
    expect(await exists(dir)).toBe(true)
  })

  test("cowork.delete with deleteFiles removes the folder too", async () => {
    const { store, command } = await setup()
    const { projectId } = (await command({ type: "cowork.create" }))?.result as { projectId: string }
    const dir = store.getProject(projectId)!.localPath

    await command({ type: "cowork.delete", projectId, deleteFiles: true })

    expect(store.getProject(projectId)).toBeNull()
    expect(await exists(dir)).toBe(false)
  })

  test("cowork.delete refuses an ordinary project and leaves it alone", async () => {
    const { store, command } = await setup()
    const project = await store.openProject("/tmp/kanna-ordinary-project", "Ordinary")

    const reply = await command({ type: "cowork.delete", projectId: project.id, deleteFiles: true })

    expect(reply?.type).toBe("error")
    expect(store.getProject(project.id)?.title).toBe("Ordinary")
  })
})
