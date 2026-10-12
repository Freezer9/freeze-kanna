import { describe, expect, test } from "bun:test"
import { createPlaneService, isPlaneId, PLANE_CACHE_TTL_MS, PLANE_MAX_ITEMS, PlaneError, type PlaneConfig } from "./plane"

const P1 = "11111111-1111-4111-8111-111111111111"
const I1 = "22222222-2222-4222-8222-222222222222"
const KEY = "plane_api_SECRET_VALUE_123"
const CONFIG: PlaneConfig = { baseUrl: "https://plane.example.com/", workspace: "acme", apiKey: KEY }

interface Call { url: URL; headers: Record<string, string> }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function page(results: unknown[], next?: string) {
  return { results, next_cursor: next ?? "", next_page_results: Boolean(next) }
}

function harness(routes: (url: URL) => Response | Promise<Response>, config: PlaneConfig = CONFIG) {
  const calls: Call[] = []
  let clock = 1_000_000
  const service = createPlaneService({
    getConfig: () => config,
    now: () => clock,
    fetch: async (input, init) => {
      const url = new URL(input)
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
      return routes(url)
    },
  })
  return { service, calls, advance: (ms: number) => { clock += ms } }
}

const projectRaw = { id: P1, identifier: "HOR", name: "Horizon", description: "d", emoji: "", archived_at: null }
const stateTodo = { id: "s1", name: "Todo", color: "#F59E0B", group: "unstarted" }
const stateDone = { id: "s2", name: "Done", color: "#46A758", group: "completed" }

function item(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    name: `Task ${n}`,
    sequence_id: n,
    priority: "high",
    state: stateTodo,
    labels: [{ id: "l1", name: "Software", color: "#8ED1FC" }],
    assignees: [{ id: "u1", first_name: "Freeze", last_name: "", display_name: "Freezer", email: "f@x.io" }],
    start_date: "2026-10-05",
    target_date: "2026-10-09T00:00:00Z",
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-02T00:00:00Z",
    completed_at: null,
    parent: null,
    archived_at: null,
    is_draft: false,
    ...overrides,
  }
}

function boardRoutes(items: unknown[], extra?: (url: URL) => Response | undefined) {
  return (url: URL) => {
    const custom = extra?.(url)
    if (custom) return custom
    const route = url.pathname.replace("/api/v1/workspaces/acme/", "")
    if (route === `projects/${P1}/`) return json(projectRaw)
    if (route === `projects/${P1}/states/`) return json(page([stateTodo, stateDone]))
    if (route === `projects/${P1}/work-items/`) return json(page(items))
    return json({ detail: "not found" }, 404)
  }
}

describe("createPlaneService", () => {
  test("sends the API key as X-API-Key to the v1 workspace routes, with the trailing slash stripped from the base URL", async () => {
    const { service, calls } = harness(() => json(page([projectRaw])))
    await service.listProjects()
    expect(calls[0]!.url.toString()).toStartWith("https://plane.example.com/api/v1/workspaces/acme/projects/?")
    expect(calls[0]!.url.searchParams.get("per_page")).toBe("100")
    expect(calls[0]!.headers["X-API-Key"]).toBe(KEY)
  })

  test("lists projects, normalized, and skips rows with no id or name", async () => {
    const { service } = harness(() => json(page([projectRaw, { id: "x" }, { ...projectRaw, id: "p2", identifier: "OLD", name: "Old", archived_at: "2026-01-01", emoji: "128512" }])))
    const result = await service.listProjects()
    expect(result.projects).toEqual([
      { id: P1, identifier: "HOR", name: "Horizon", description: "d", emoji: null, archived: false },
      { id: "p2", identifier: "OLD", name: "Old", description: "d", emoji: "128512", archived: true },
    ])
    expect(result.fetchedAt).toBe(1_000_000)
  })

  test("builds a board: project, states in Plane's order, and items with identifier, dates, labels, assignees and a UI link", async () => {
    const { service } = harness(boardRoutes([item(533)]))
    const board = await service.getProjectBoard(P1)

    expect(board.project.identifier).toBe("HOR")
    expect(board.states.map((state) => state.name)).toEqual(["Todo", "Done"])
    expect(board.truncated).toBe(false)
    expect(board.items).toHaveLength(1)
    expect(board.items[0]).toMatchObject({
      identifier: "HOR-533",
      sequenceId: 533,
      name: "Task 533",
      priority: "high",
      startDate: "2026-10-05",
      targetDate: "2026-10-09",
      parentId: null,
      state: { id: "s1", name: "Todo", group: "unstarted" },
      labels: [{ id: "l1", name: "Software", color: "#8ED1FC" }],
      assignees: [{ id: "u1", displayName: "Freezer" }],
      url: `https://plane.example.com/acme/projects/${P1}/issues/${board.items[0]!.id}`,
    })
  })

  test("asks for the items with expanded state, labels and assignees", async () => {
    const { service, calls } = harness(boardRoutes([]))
    await service.getProjectBoard(P1)
    const itemsCall = calls.find((call) => call.url.pathname.endsWith("/work-items/"))!
    expect(itemsCall.url.searchParams.get("expand")).toBe("state,labels,assignees")
  })

  test("copes with missing fields: a state given as an id, no state, an unknown priority, bad dates", async () => {
    const odd = item(1, { state: "s2", priority: "weird", start_date: "soon", target_date: null, labels: ["x"], assignees: null, name: "" })
    const stateless = item(2, { state: undefined })
    const { service } = harness(boardRoutes([odd, stateless]))
    const { items } = await service.getProjectBoard(P1)

    expect(items[0]).toMatchObject({ name: "Untitled", priority: "none", startDate: null, targetDate: null, labels: [], assignees: [], state: { id: "s2", name: "Done" } })
    expect(items[1]!.state).toMatchObject({ id: "unknown", name: "No state" })
  })

  test("leaves out archived items, drafts and deleted items", async () => {
    const { service } = harness(boardRoutes([item(1), item(2, { archived_at: "2026-10-01" }), item(3, { is_draft: true }), item(4, { deleted_at: "2026-10-01" })]))
    const { items } = await service.getProjectBoard(P1)
    expect(items.map((entry) => entry.sequenceId)).toEqual([1])
  })

  test("follows the cursor through every page", async () => {
    const calls: string[] = []
    const { service } = harness((url) => {
      if (!url.pathname.endsWith("/work-items/")) return boardRoutes([])(url)
      calls.push(url.searchParams.get("cursor") ?? "")
      const cursor = url.searchParams.get("cursor")
      if (!cursor) return json(page([item(1), item(2)], "100:1:0"))
      if (cursor === "100:1:0") return json(page([item(3)], "200:2:0"))
      return json(page([item(4)]))
    })
    const { items, truncated } = await service.getProjectBoard(P1)
    expect(calls).toEqual(["", "100:1:0", "200:2:0"])
    expect(items.map((entry) => entry.sequenceId)).toEqual([1, 2, 3, 4])
    expect(truncated).toBe(false)
  })

  test("stops at the cap and says the list is truncated", async () => {
    let served = 0
    const { service } = harness((url) => {
      if (!url.pathname.endsWith("/work-items/")) return boardRoutes([])(url)
      const rows = Array.from({ length: 100 }, () => item(++served))
      return json(page(rows, `${served}:1:0`))
    })
    const { items, truncated } = await service.getProjectBoard(P1)
    expect(items).toHaveLength(PLANE_MAX_ITEMS)
    expect(truncated).toBe(true)
    expect(served).toBeLessThanOrEqual(PLANE_MAX_ITEMS + 100)
  })

  test("answers from the cache for 30 seconds, then asks again; force always asks", async () => {
    const { service, calls, advance } = harness(() => json(page([projectRaw])))
    await service.listProjects()
    await service.listProjects()
    expect(calls).toHaveLength(1)

    advance(PLANE_CACHE_TTL_MS - 1)
    await service.listProjects()
    expect(calls).toHaveLength(1)

    advance(2)
    await service.listProjects()
    expect(calls).toHaveLength(2)

    await service.listProjects(true)
    expect(calls).toHaveLength(3)
  })

  test("does not share a cache between two keys", async () => {
    let apiKey = "key-one"
    const calls: string[] = []
    const service = createPlaneService({
      getConfig: () => ({ ...CONFIG, apiKey }),
      fetch: async (input) => { calls.push(input); return json(page([projectRaw])) },
    })
    await service.listProjects()
    apiKey = "key-two"
    await service.listProjects()
    expect(calls).toHaveLength(2)
  })

  test("reads one work item with its description, comments in order, and links", async () => {
    const { service } = harness((url) => {
      const route = url.pathname.replace("/api/v1/workspaces/acme/", "")
      if (route === `projects/${P1}/`) return json(projectRaw)
      if (route === `projects/${P1}/states/`) return json(page([stateTodo]))
      if (route === `projects/${P1}/work-items/${I1}/`) return json({ ...item(7, { id: I1 }), description_html: "<p>Hello</p>" })
      if (route === `projects/${P1}/work-items/${I1}/comments/`) {
        return json(page([
          { id: "c2", comment_html: "<p>second</p>", created_at: "2026-10-03T00:00:00Z", actor_detail: { display_name: "Gandi" } },
          { id: "c1", comment_html: "<p>first</p>", created_at: "2026-10-02T00:00:00Z", actor: { first_name: "Freeze", last_name: "A" } },
          { id: "c0", comment_html: "<p>third</p>", created_at: "2026-10-04T00:00:00Z" },
        ]))
      }
      if (route === `projects/${P1}/work-items/${I1}/links/`) return json(page([{ id: "k1", title: "", url: "https://x.io/a" }, { id: "k2", title: "Spec", url: "https://x.io/b" }, { id: "k3" }]))
      return json({}, 404)
    })
    const detail = await service.getWorkItem(P1, I1)

    expect(detail.identifier).toBe("HOR-7")
    expect(detail.descriptionHtml).toBe("<p>Hello</p>")
    expect(detail.comments.map((comment) => [comment.id, comment.author])).toEqual([["c1", "Freeze A"], ["c2", "Gandi"], ["c0", "Someone"]])
    expect(detail.links).toEqual([{ id: "k1", title: "https://x.io/a", url: "https://x.io/a" }, { id: "k2", title: "Spec", url: "https://x.io/b" }])
  })

  test("refuses ids that are not UUIDs before any request is made", async () => {
    const { service, calls } = harness(() => json({}))
    await expect(service.getProjectBoard("../../etc/passwd")).rejects.toThrow("not a Plane id")
    await expect(service.getWorkItem(P1, "1; drop")).rejects.toThrow("not a Plane id")
    expect(calls).toHaveLength(0)
    expect(isPlaneId(P1)).toBe(true)
    expect(isPlaneId("p1")).toBe(false)
  })
})

describe("errors", () => {
  async function failure(run: () => Promise<unknown>) {
    try {
      await run()
    } catch (error) {
      return error as Error
    }
    throw new Error("Expected a failure")
  }

  test("says Plane is not set up when there is no key, without calling Plane", async () => {
    const { service, calls } = harness(() => json({}), { ...CONFIG, apiKey: "" })
    const error = await failure(() => service.listProjects())
    expect(error).toBeInstanceOf(PlaneError)
    expect(error.message).toBe("Plane is not set up: add the API key in Settings → Plane")
    expect(calls).toHaveLength(0)
  })

  test("maps 401 and 403 to a rejected key", async () => {
    for (const status of [401, 403]) {
      const { service } = harness(() => json({ detail: "no" }, status))
      expect((await failure(() => service.listProjects())).message).toBe("Plane rejected the API key")
    }
  })

  test("maps 404 to a missing project, and a missing work item", async () => {
    const { service } = harness(() => json({}, 404))
    expect((await failure(() => service.getProjectBoard(P1))).message).toBe("Plane project not found")

    const { service: itemMissing } = harness((url) => {
      if (url.pathname.endsWith(`/${I1}/`) || url.pathname.includes(`/${I1}/`)) return json({}, 404)
      if (url.pathname.endsWith("/states/")) return json(page([stateTodo]))
      return json(projectRaw)
    })
    expect((await failure(() => itemMissing.getWorkItem(P1, I1))).message).toBe("Plane work item not found")
  })

  test("maps a network failure and a timeout to 'Could not reach Plane at <host>'", async () => {
    const down = createPlaneService({ getConfig: () => CONFIG, fetch: async () => { throw new TypeError("fetch failed") } })
    expect((await failure(() => down.listProjects())).message).toBe("Could not reach Plane at plane.example.com")

    const slow = createPlaneService({
      getConfig: () => CONFIG,
      fetch: async () => { throw new DOMException("The operation timed out", "TimeoutError") },
    })
    expect((await failure(() => slow.listProjects())).message).toBe("Could not reach Plane at plane.example.com")
  })

  test("reports other statuses and unreadable answers plainly", async () => {
    const { service: broken } = harness(() => json({}, 500))
    expect((await failure(() => broken.listProjects())).message).toBe("Plane answered with HTTP 500")

    const { service: garbled } = harness(() => new Response("<html>", { status: 200 }))
    expect((await failure(() => garbled.listProjects())).message).toBe("Plane sent an answer that could not be read")
  })

  test("never puts the API key in an error message", async () => {
    const cases: Array<() => Response> = [() => json({}, 401), () => json({}, 404), () => json({}, 500), () => new Response("x", { status: 200 })]
    for (const respond of cases) {
      const { service } = harness(() => respond())
      const error = await failure(() => service.listProjects())
      expect(error.message).not.toContain(KEY)
      expect(String(error.stack)).not.toContain(KEY)
    }
    const down = createPlaneService({ getConfig: () => CONFIG, fetch: async () => { throw new Error(`boom ${KEY}`) } })
    expect((await failure(() => down.listProjects())).message).not.toContain(KEY)
  })

  test("keeps at most three requests in flight", async () => {
    let inFlight = 0
    let peak = 0
    const service = createPlaneService({
      getConfig: () => CONFIG,
      fetch: async (input) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 10))
        inFlight -= 1
        const url = new URL(input)
        if (url.pathname.endsWith("/comments/") || url.pathname.endsWith("/links/")) return json(page([]))
        if (url.pathname.endsWith("/states/")) return json(page([stateTodo]))
        if (url.pathname.endsWith(`/${I1}/`)) return json(item(1, { id: I1 }))
        return json(projectRaw)
      },
    })
    await service.getWorkItem(P1, I1)
    expect(peak).toBeLessThanOrEqual(3)
    expect(peak).toBeGreaterThan(1)
  })
})
