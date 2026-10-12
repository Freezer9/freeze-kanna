import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { PlaneListProjectsResult, PlaneProjectBoard, PlaneWorkItemDetail } from "../shared/plane"
import { PROTOCOL_VERSION } from "../shared/types"
import { EventStore } from "./event-store"
import { PlaneError, type PlaneService } from "./plane"
import { createWsRouter } from "./ws-router"

const P1 = "11111111-1111-4111-8111-111111111111"
const I1 = "22222222-2222-4222-8222-222222222222"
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

const projects: PlaneListProjectsResult = { projects: [{ id: P1, identifier: "HOR", name: "Horizon", description: "", emoji: null, archived: false }], fetchedAt: 5 }
const board = { project: projects.projects[0], states: [], items: [], truncated: false, fetchedAt: 6 } as unknown as PlaneProjectBoard
const detail = { id: I1, identifier: "HOR-1", descriptionHtml: "<p>x</p>", comments: [], links: [] } as unknown as PlaneWorkItemDetail

function fakeService() {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const service: PlaneService = {
    listProjects: async (...args: unknown[]) => { calls.push({ method: "listProjects", args }); return projects },
    getProjectBoard: async (...args: unknown[]) => { calls.push({ method: "getProjectBoard", args }); return board },
    getWorkItem: async (...args: unknown[]) => { calls.push({ method: "getWorkItem", args }); return detail },
  }
  return { service, calls }
}

async function setup(plane?: PlaneService) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "kanna-plane-router-"))
  tempDirs.push(dataDir)
  const store = new EventStore(dataDir)
  await store.initialize()
  const router = createWsRouter({
    plane,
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
  return { command }
}

describe("plane commands", () => {
  test("plane.listProjects answers with the service's projects and passes force along", async () => {
    const { service, calls } = fakeService()
    const { command } = await setup(service)

    const reply = await command({ type: "plane.listProjects", force: true })

    expect(reply).toMatchObject({ type: "ack", result: projects })
    expect(calls).toEqual([{ method: "listProjects", args: [true] }])
  })

  test("plane.getProjectBoard and plane.getWorkItem answer with the service's data", async () => {
    const { service, calls } = fakeService()
    const { command } = await setup(service)

    expect(await command({ type: "plane.getProjectBoard", projectId: P1 })).toMatchObject({ type: "ack", result: board })
    expect(await command({ type: "plane.getWorkItem", projectId: P1, itemId: I1 })).toMatchObject({ type: "ack", result: detail })
    expect(calls).toEqual([
      { method: "getProjectBoard", args: [P1, undefined] },
      { method: "getWorkItem", args: [P1, I1] },
    ])
  })

  test("refuses an id that is not a UUID before the service is called", async () => {
    const { service, calls } = fakeService()
    const { command } = await setup(service)

    for (const bad of ["../../etc/passwd", "123", "", `${P1}/../x`, 42]) {
      expect(await command({ type: "plane.getProjectBoard", projectId: bad })).toMatchObject({ type: "error", message: "That is not a Plane id" })
    }
    expect(await command({ type: "plane.getWorkItem", projectId: P1, itemId: "nope" })).toMatchObject({ type: "error", message: "That is not a Plane id" })
    expect(await command({ type: "plane.getWorkItem", projectId: "nope", itemId: I1 })).toMatchObject({ type: "error", message: "That is not a Plane id" })
    expect(calls).toHaveLength(0)
  })

  test("a service error reaches the client as its own message", async () => {
    const { command } = await setup({
      listProjects: async () => { throw new PlaneError("Plane rejected the API key") },
      getProjectBoard: async () => board,
      getWorkItem: async () => detail,
    })
    expect(await command({ type: "plane.listProjects" })).toMatchObject({ type: "error", message: "Plane rejected the API key" })
  })

  test("says so when the server has no Plane service", async () => {
    const { command } = await setup()
    expect(await command({ type: "plane.listProjects" })).toMatchObject({ type: "error", message: "Plane is not available on this server" })
  })
})
