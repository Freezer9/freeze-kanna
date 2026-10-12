/**
 * What Kanna shows of a self-hosted Plane (makeplane/plane), read-only. The
 * server turns Plane's v1 REST responses into these shapes, so the client
 * never sees Plane's own field names or its API key.
 */

export type PlanePriority = "urgent" | "high" | "medium" | "low" | "none"

/** Plane's state groups, in the order a board lists them. */
export type PlaneStateGroup = "backlog" | "unstarted" | "started" | "completed" | "cancelled"

export const PLANE_STATE_GROUP_ORDER: readonly PlaneStateGroup[] = ["backlog", "unstarted", "started", "completed", "cancelled"]

export interface PlaneProjectSummary {
  id: string
  /** The short prefix on its work items, e.g. "HOR". */
  identifier: string
  name: string
  description: string
  emoji: string | null
  archived: boolean
}

export interface PlaneState {
  id: string
  name: string
  /** A hex colour such as "#F59E0B". */
  color: string
  group: PlaneStateGroup
}

export interface PlaneLabel {
  id: string
  name: string
  color: string
}

export interface PlanePerson {
  id: string
  displayName: string
}

export interface PlaneWorkItem {
  id: string
  /** The number after the project prefix: 533 in "HOR-533". */
  sequenceId: number
  /** "HOR-533". */
  identifier: string
  name: string
  priority: PlanePriority
  state: PlaneState
  labels: PlaneLabel[]
  assignees: PlanePerson[]
  /** `YYYY-MM-DD`, or null. */
  startDate: string | null
  targetDate: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
  parentId: string | null
  /** The item's page in Plane's own UI. */
  url: string
}

/** Everything the list, board and timeline views draw, in one answer. */
export interface PlaneProjectBoard {
  project: PlaneProjectSummary
  /** In Plane's own order, which is the board's column order within a group. */
  states: PlaneState[]
  items: PlaneWorkItem[]
  /** More items exist than were fetched (the server caps a project at 2,000). */
  truncated: boolean
  /** Epoch ms; the answer may come from a short cache. */
  fetchedAt: number
}

export interface PlaneComment {
  id: string
  author: string
  createdAt: string
  /** Plane's HTML. Sanitize before rendering. */
  html: string
}

export interface PlaneLink {
  id: string
  title: string
  url: string
}

export interface PlaneWorkItemDetail extends PlaneWorkItem {
  /** Plane's HTML. Sanitize before rendering. */
  descriptionHtml: string
  comments: PlaneComment[]
  links: PlaneLink[]
}

export interface PlaneListProjectsResult {
  projects: PlaneProjectSummary[]
  fetchedAt: number
}
