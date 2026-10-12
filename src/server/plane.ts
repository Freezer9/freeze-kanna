import { createHash } from "node:crypto"
import {
  PLANE_STATE_GROUP_ORDER,
  type PlaneComment,
  type PlaneLabel,
  type PlaneLink,
  type PlaneListProjectsResult,
  type PlanePerson,
  type PlanePriority,
  type PlaneProjectBoard,
  type PlaneProjectSummary,
  type PlaneState,
  type PlaneStateGroup,
  type PlaneWorkItem,
  type PlaneWorkItemDetail,
} from "../shared/plane"

export interface PlaneConfig {
  baseUrl: string
  workspace: string
  apiKey: string
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
type Raw = Record<string, unknown>

export const PLANE_PAGE_SIZE = 100
export const PLANE_MAX_ITEMS = 2_000
export const PLANE_CACHE_TTL_MS = 30_000
export const PLANE_REQUEST_TIMEOUT_MS = 15_000
const MAX_CONCURRENT_REQUESTS = 3
const PRIORITIES: readonly PlanePriority[] = ["urgent", "high", "medium", "low", "none"]
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An error whose message is fit to show the user. It never carries the API key. */
export class PlaneError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PlaneError"
  }
}

export function isPlaneId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

function asRecord(value: unknown): Raw | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Raw : null
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function asDate(value: unknown): string | null {
  const text = asString(value)
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null
}

function personName(raw: Raw): string {
  const first = [asString(raw.first_name), asString(raw.last_name)].filter(Boolean).join(" ")
  return asString(raw.display_name) || first || asString(raw.email) || "Someone"
}

function normalizeProject(raw: Raw): PlaneProjectSummary | null {
  const id = asString(raw.id)
  const name = asString(raw.name)
  if (!id || !name) return null
  return {
    id,
    identifier: asString(raw.identifier),
    name,
    description: asString(raw.description),
    emoji: asString(raw.emoji) || null,
    archived: Boolean(raw.archived_at),
  }
}

function normalizeState(raw: Raw): PlaneState | null {
  const id = asString(raw.id)
  if (!id) return null
  const group = asString(raw.group) as PlaneStateGroup
  return {
    id,
    name: asString(raw.name) || "State",
    color: asString(raw.color) || "#9CA3AF",
    group: PLANE_STATE_GROUP_ORDER.includes(group) ? group : "unstarted",
  }
}

const UNKNOWN_STATE: PlaneState = { id: "unknown", name: "No state", color: "#9CA3AF", group: "backlog" }

function normalizeWorkItem(raw: Raw, project: PlaneProjectSummary, statesById: ReadonlyMap<string, PlaneState>, baseUrl: string, workspace: string): PlaneWorkItem | null {
  const id = asString(raw.id)
  if (!id || raw.archived_at || raw.deleted_at || raw.is_draft === true) return null
  const embeddedState = asRecord(raw.state)
  const stateId = embeddedState ? asString(embeddedState.id) : asString(raw.state)
  const state = (embeddedState ? normalizeState(embeddedState) : null) ?? statesById.get(stateId) ?? UNKNOWN_STATE
  const sequenceId = Number(raw.sequence_id) || 0
  const priority = asString(raw.priority) as PlanePriority
  const labels: PlaneLabel[] = Array.isArray(raw.labels)
    ? raw.labels.flatMap((entry) => {
      const label = asRecord(entry)
      const labelId = label ? asString(label.id) : ""
      return label && labelId ? [{ id: labelId, name: asString(label.name) || "Label", color: asString(label.color) || "#9CA3AF" }] : []
    })
    : []
  const assignees: PlanePerson[] = Array.isArray(raw.assignees)
    ? raw.assignees.flatMap((entry) => {
      const person = asRecord(entry)
      const personId = person ? asString(person.id) : ""
      return person && personId ? [{ id: personId, displayName: personName(person) }] : []
    })
    : []
  return {
    id,
    sequenceId,
    identifier: `${project.identifier}-${sequenceId}`,
    name: asString(raw.name) || "Untitled",
    priority: PRIORITIES.includes(priority) ? priority : "none",
    state,
    labels,
    assignees,
    startDate: asDate(raw.start_date),
    targetDate: asDate(raw.target_date),
    createdAt: asString(raw.created_at),
    updatedAt: asString(raw.updated_at),
    completedAt: asString(raw.completed_at) || null,
    parentId: asString(raw.parent) || null,
    url: `${baseUrl}/${workspace}/projects/${project.id}/issues/${id}`,
  }
}

interface PlaneServiceDeps {
  getConfig: () => PlaneConfig
  fetch?: FetchLike
  now?: () => number
}

export function createPlaneService({ getConfig, fetch: fetchImpl = fetch, now = Date.now }: PlaneServiceDeps) {
  const cache = new Map<string, { at: number; value: unknown }>()
  let active = 0
  const waiting: Array<() => void> = []

  async function withSlot<T>(run: () => Promise<T>): Promise<T> {
    if (active >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve) => waiting.push(resolve))
    active += 1
    try {
      return await run()
    } finally {
      active -= 1
      waiting.shift()?.()
    }
  }

  function requireConfig(): PlaneConfig {
    const config = getConfig()
    if (!config.apiKey) throw new PlaneError("Plane is not set up: add the API key in Settings → Plane")
    return { ...config, baseUrl: config.baseUrl.replace(/\/+$/, "") }
  }

  async function get(config: PlaneConfig, route: string, query: Record<string, string> = {}, notFound = "Plane project not found"): Promise<Raw> {
    const url = new URL(`${config.baseUrl}/api/v1/workspaces/${encodeURIComponent(config.workspace)}/${route}`)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    const host = url.host
    let response: Response
    try {
      response = await withSlot(() => fetchImpl(url.toString(), {
        headers: { "X-API-Key": config.apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(PLANE_REQUEST_TIMEOUT_MS),
      }))
    } catch {
      throw new PlaneError(`Could not reach Plane at ${host}`)
    }
    if (response.status === 401 || response.status === 403) throw new PlaneError("Plane rejected the API key")
    if (response.status === 404) throw new PlaneError(notFound)
    if (!response.ok) throw new PlaneError(`Plane answered with HTTP ${response.status}`)
    try {
      return asRecord(await response.json()) ?? {}
    } catch {
      throw new PlaneError("Plane sent an answer that could not be read")
    }
  }

  async function getAll(config: PlaneConfig, route: string, query: Record<string, string> = {}, cap = PLANE_MAX_ITEMS, notFound?: string) {
    const results: Raw[] = []
    let cursor: string | null = null
    let truncated = false
    for (let page = 0; page < Math.ceil(cap / PLANE_PAGE_SIZE) + 1; page += 1) {
      const body: Raw = await get(config, route, { ...query, per_page: String(PLANE_PAGE_SIZE), ...(cursor ? { cursor } : {}) }, notFound)
      const rows: unknown[] = Array.isArray(body.results) ? body.results : []
      for (const row of rows) {
        const record = asRecord(row)
        if (record) results.push(record)
      }
      const next = asString(body.next_cursor)
      if (body.next_page_results !== true || !next) break
      if (results.length >= cap) {
        truncated = true
        break
      }
      cursor = next
    }
    return { results: results.slice(0, cap), truncated: truncated || results.length > cap }
  }

  async function cached<T>(config: PlaneConfig, route: string, force: boolean | undefined, load: () => Promise<T>): Promise<T> {
    const key = `${config.baseUrl}|${config.workspace}|${createHash("sha256").update(config.apiKey).digest("hex").slice(0, 16)}|${route}`
    const hit = cache.get(key)
    if (!force && hit && now() - hit.at < PLANE_CACHE_TTL_MS) return hit.value as T
    const value = await load()
    cache.set(key, { at: now(), value })
    return value
  }

  function requireId(value: string) {
    if (!isPlaneId(value)) throw new PlaneError("That is not a Plane id")
  }

  async function loadProject(config: PlaneConfig, projectId: string, force?: boolean) {
    return cached(config, `project:${projectId}`, force, async () => {
      const project = normalizeProject(await get(config, `projects/${projectId}/`))
      if (!project) throw new PlaneError("Plane project not found")
      return project
    })
  }

  async function loadStates(config: PlaneConfig, projectId: string, force?: boolean) {
    return cached(config, `states:${projectId}`, force, async () => {
      const { results } = await getAll(config, `projects/${projectId}/states/`, {}, 500)
      return results.flatMap((raw) => normalizeState(raw) ?? [])
    })
  }

  return {
    async listProjects(force?: boolean): Promise<PlaneListProjectsResult> {
      const config = requireConfig()
      return cached(config, "projects", force, async () => {
        const { results } = await getAll(config, "projects/", {}, 500)
        return { projects: results.flatMap((raw) => normalizeProject(raw) ?? []), fetchedAt: now() }
      })
    },

    async getProjectBoard(projectId: string, force?: boolean): Promise<PlaneProjectBoard> {
      requireId(projectId)
      const config = requireConfig()
      return cached(config, `board:${projectId}`, force, async () => {
        const [project, states, fetched] = await Promise.all([
          loadProject(config, projectId, true),
          loadStates(config, projectId, true),
          getAll(config, `projects/${projectId}/work-items/`, { expand: "state,labels,assignees" }),
        ])
        const statesById = new Map(states.map((state) => [state.id, state]))
        return {
          project,
          states,
          items: fetched.results.flatMap((raw) => normalizeWorkItem(raw, project, statesById, config.baseUrl, config.workspace) ?? []),
          truncated: fetched.truncated,
          fetchedAt: now(),
        }
      })
    },

    async getWorkItem(projectId: string, itemId: string): Promise<PlaneWorkItemDetail> {
      requireId(projectId)
      requireId(itemId)
      const config = requireConfig()
      const itemRoute = `projects/${projectId}/work-items/${itemId}/`
      const notFound = "Plane work item not found"
      const [project, states, raw, comments, links] = await Promise.all([
        loadProject(config, projectId),
        loadStates(config, projectId),
        get(config, itemRoute, { expand: "state,labels,assignees" }, notFound),
        getAll(config, `${itemRoute}comments/`, {}, 200, notFound),
        getAll(config, `${itemRoute}links/`, {}, 100, notFound),
      ])
      const item = normalizeWorkItem(raw, project, new Map(states.map((state) => [state.id, state])), config.baseUrl, config.workspace)
      if (!item) throw new PlaneError(notFound)
      return {
        ...item,
        descriptionHtml: asString(raw.description_html),
        comments: comments.results
          .flatMap((entry): PlaneComment[] => {
            const id = asString(entry.id)
            if (!id) return []
            const actor = asRecord(entry.actor_detail) ?? asRecord(entry.created_by_detail) ?? asRecord(entry.actor)
            return [{ id, author: actor ? personName(actor) : "Someone", createdAt: asString(entry.created_at), html: asString(entry.comment_html) }]
          })
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
        links: links.results.flatMap((entry): PlaneLink[] => {
          const id = asString(entry.id)
          const url = asString(entry.url)
          return id && url ? [{ id, title: asString(entry.title) || url, url }] : []
        }),
      }
    },
  }
}

export type PlaneService = ReturnType<typeof createPlaneService>
