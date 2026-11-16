import { afterEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PROTOCOL_VERSION } from "../shared/types"
import { NoopAnalyticsReporter } from "./analytics"
import { createChatCommands } from "./chat-commands"
import { runGit } from "./diff-store"
import { EventStore } from "./event-store"
import { ExpertService } from "./experts"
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

async function git(args: string[], cwd: string) {
  const result = await runGit(args, cwd)
  if (result.exitCode !== 0) throw new Error(result.stderr)
}

async function setup() {
  const dataDir = await mkdtemp(path.join(tmpdir(), "kanna-expert-router-"))
  const expertsRoot = await mkdtemp(path.join(tmpdir(), "kanna-expert-root-"))
  const repo = await mkdtemp(path.join(tmpdir(), "kanna-expert-repo-"))
  tempDirs.push(dataDir, expertsRoot, repo)
  await git(["init", "-b", "main"], repo)
  await git(["config", "user.email", "t@example.com"], repo)
  await git(["config", "user.name", "T"], repo)
  await writeFile(path.join(repo, "a.txt"), "a\n")
  await git(["add", "."], repo)
  await git(["commit", "-m", "init"], repo)

  const store = new EventStore(dataDir)
  await store.initialize()
  const project = await store.openProject(repo, "Repo")
  const agent = { getActiveStatuses: () => new Map(), getDrainingChatIds: () => new Set(), orchestration: null } as never
  const chatCommands = createChatCommands({ store, agent, analytics: NoopAnalyticsReporter })
  const experts = new ExpertService({ filePath: path.join(dataDir, "experts.json"), root: expertsRoot, store, chatCommands, onChange: () => {} })
  await experts.initialize()
  const router = createWsRouter({
    store,
    chatCommands,
    experts,
    unii: { chatIds: () => [] } as never,
    diffStore: {} as never,
    worktreeProbe: { getStates: () => new Map(), getRepoLabels: () => new Map(), getProjectsWithoutRepo: () => new Set() },
    agent,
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
  return { store, experts, command, ws, router, projectId: project.id }
}

describe("expert commands", () => {
  test("expert.create makes a worktree project and a chat, and remove takes them away", async () => {
    const { store, command, projectId } = await setup()

    const created = await command({ type: "expert.create", projectId, name: "Billing", focus: "Invoices" })
    expect(created?.type).toBe("ack")
    const expert = created?.result as { id: string; expertProjectId: string; chatId: string; worktreePath: string }
    expect(store.getProject(expert.expertProjectId)).toMatchObject({ kind: "expert", localPath: expert.worktreePath })
    expect(store.getChat(expert.chatId)?.projectId).toBe(expert.expertProjectId)
    expect(existsSync(expert.worktreePath)).toBe(true)

    const removed = await command({ type: "expert.remove", projectId, expertId: expert.id })
    expect(removed?.type).toBe("ack")
    expect(existsSync(expert.worktreePath)).toBe(false)
  })

  test("the sweep for stale empty chats leaves an expert's chat and the Head's alone", async () => {
    const { store, router, command, projectId } = await setup()
    const expert = (await command({ type: "expert.create", projectId, name: "Billing", focus: "Invoices" }))?.result as { chatId: string }
    const head = ((await command({ type: "expert.openHead", projectId }))?.result as { chatId: string }).chatId
    const plain = (await store.createChat(projectId)).id
    for (const chatId of [expert.chatId, head, plain]) store.state.chatsById.get(chatId)!.createdAt = 0

    await router.pruneStaleEmptyChats()

    expect(store.getChat(expert.chatId)?.deletedAt).toBeUndefined()
    expect(store.getChat(head)?.deletedAt).toBeUndefined()
    expect(store.getChat(plain)).toBeFalsy()
  })

  test("a second expert for the same feature is refused", async () => {
    const { command, projectId } = await setup()
    await command({ type: "expert.create", projectId, name: "Billing", focus: "Invoices" })
    const second = await command({ type: "expert.create", projectId, name: "Other", focus: "invoices" })
    expect(second?.type).toBe("error")
  })

  test("expert.openHead makes the Head of Product chat once", async () => {
    const { store, command, projectId } = await setup()
    const first = (await command({ type: "expert.openHead", projectId }))?.result as { chatId: string }
    const again = (await command({ type: "expert.openHead", projectId }))?.result as { chatId: string }
    expect(again.chatId).toBe(first.chatId)
    expect(store.getChat(first.chatId)?.title).toBe("Head of Product")
  })

  test("the experts topic carries the project's experts and proposals", async () => {
    const { command, ws, router, projectId, experts } = await setup()
    await experts.propose(projectId, { name: "Search", focus: "Search" })
    await command({ type: "expert.create", projectId, name: "Billing", focus: "Invoices" })
    await router.handleMessage(ws as never, JSON.stringify({ v: PROTOCOL_VERSION, type: "subscribe", id: "s1", topic: { type: "experts", projectId } }))

    const snapshot = [...ws.sent].reverse().find((message) => message.id === "s1" && message.type === "snapshot") as { snapshot: { type: string; data: { experts: unknown[]; proposals: unknown[] } } }
    expect(snapshot.snapshot.type).toBe("experts")
    expect(snapshot.snapshot.data.experts).toHaveLength(1)
    expect(snapshot.snapshot.data.proposals).toHaveLength(1)
  })

  test("an unknown project is refused", async () => {
    const { command } = await setup()
    const reply = await command({ type: "expert.create", projectId: "missing", name: "A", focus: "B" })
    expect(reply?.type).toBe("error")
  })

  test("unii.open and expert.openHead open the same chat: the Head of Product is the UniiChat", async () => {
    const { command, projectId } = await setup()
    const head = (await command({ type: "expert.openHead", projectId }))?.result as { chatId: string }
    expect((await command({ type: "unii.open", projectId }))?.result).toEqual({ chatId: head.chatId })
  })
})
