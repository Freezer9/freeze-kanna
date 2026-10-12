import {
  PLANE_STATE_GROUP_ORDER,
  type PlanePerson,
  type PlanePriority,
  type PlaneLabel,
  type PlaneState,
  type PlaneStateGroup,
  type PlaneWorkItem,
} from "../../../shared/plane"

export const PRIORITY_ORDER: readonly PlanePriority[] = ["urgent", "high", "medium", "low", "none"]

/** The "no assignee" choice in the assignee filter. */
export const UNASSIGNED_FILTER_ID = "__unassigned__"

export function priorityRank(priority: PlanePriority): number {
  const rank = PRIORITY_ORDER.indexOf(priority)
  return rank === -1 ? PRIORITY_ORDER.length : rank
}

export function stateGroupRank(group: PlaneStateGroup): number {
  const rank = PLANE_STATE_GROUP_ORDER.indexOf(group)
  return rank === -1 ? PLANE_STATE_GROUP_ORDER.length : rank
}

export interface PlaneFilters {
  query: string
  stateGroups: PlaneStateGroup[]
  priorities: PlanePriority[]
  assigneeIds: string[]
  labelIds: string[]
}

export const EMPTY_PLANE_FILTERS: PlaneFilters = {
  query: "",
  stateGroups: [],
  priorities: [],
  assigneeIds: [],
  labelIds: [],
}

export function hasActiveFilters(filters: PlaneFilters): boolean {
  return filters.query.trim() !== ""
    || filters.stateGroups.length > 0
    || filters.priorities.length > 0
    || filters.assigneeIds.length > 0
    || filters.labelIds.length > 0
}

/** Every word of the query in the identifier or title, in any order, ignoring case; every other filter an item must satisfy when it is set. */
export function filterItems(items: readonly PlaneWorkItem[], filters: PlaneFilters): PlaneWorkItem[] {
  const words = filters.query.toLowerCase().split(/\s+/u).filter(Boolean)
  return items.filter((item) => {
    if (words.length > 0) {
      const haystack = `${item.identifier} ${item.name}`.toLowerCase()
      if (!words.every((word) => haystack.includes(word))) return false
    }
    if (filters.stateGroups.length > 0 && !filters.stateGroups.includes(item.state.group)) return false
    if (filters.priorities.length > 0 && !filters.priorities.includes(item.priority)) return false
    if (filters.assigneeIds.length > 0) {
      const matches = item.assignees.length === 0
        ? filters.assigneeIds.includes(UNASSIGNED_FILTER_ID)
        : item.assignees.some((person) => filters.assigneeIds.includes(person.id))
      if (!matches) return false
    }
    if (filters.labelIds.length > 0 && !item.labels.some((label) => filters.labelIds.includes(label.id))) return false
    return true
  })
}

/** State group first, then priority, then the newest number: the order the list reads in. */
export function compareItems(left: PlaneWorkItem, right: PlaneWorkItem): number {
  return stateGroupRank(left.state.group) - stateGroupRank(right.state.group)
    || priorityRank(left.priority) - priorityRank(right.priority)
    || right.sequenceId - left.sequenceId
}

export function sortItems(items: readonly PlaneWorkItem[]): PlaneWorkItem[] {
  return [...items].sort(compareItems)
}

export interface PlaneBoardColumn {
  state: PlaneState
  items: PlaneWorkItem[]
}

/**
 * One column per state, grouped by PLANE_STATE_GROUP_ORDER and in the server's
 * order within a group. A state only an item names (the server's list lacked
 * it) still gets its column, after the known ones of its group.
 */
export function buildBoardColumns(states: readonly PlaneState[], items: readonly PlaneWorkItem[]): PlaneBoardColumn[] {
  const known = new Map<string, PlaneState>(states.map((state) => [state.id, state]))
  for (const item of items) {
    if (!known.has(item.state.id)) known.set(item.state.id, item.state)
  }
  const order = [...known.values()]
  const indexById = new Map(order.map((state, index) => [state.id, index]))
  order.sort((left, right) => stateGroupRank(left.group) - stateGroupRank(right.group) || (indexById.get(left.id) ?? 0) - (indexById.get(right.id) ?? 0))

  const byState = new Map<string, PlaneWorkItem[]>(order.map((state) => [state.id, []]))
  for (const item of items) byState.get(item.state.id)?.push(item)
  return order.map((state) => ({
    state,
    items: (byState.get(state.id) ?? []).sort((left, right) => priorityRank(left.priority) - priorityRank(right.priority) || right.sequenceId - left.sequenceId),
  }))
}

/** `YYYY-MM-DD` for a moment in the viewer's own time zone. */
export function todayYmd(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${month}-${day}`
}

/** Past its target date and not finished. */
export function isOverdue(item: Pick<PlaneWorkItem, "targetDate" | "state">, today: string): boolean {
  if (!item.targetDate) return false
  if (item.state.group === "completed" || item.state.group === "cancelled") return false
  return item.targetDate < today
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/u).filter(Boolean)
  if (parts.length === 0) return "?"
  const first = [...parts[0]!][0] ?? "?"
  const second = parts.length > 1 ? [...parts[parts.length - 1]!][0] ?? "" : ""
  return (first + second).toUpperCase()
}

export function collectPeople(items: readonly PlaneWorkItem[]): PlanePerson[] {
  const people = new Map<string, PlanePerson>()
  for (const item of items) for (const person of item.assignees) people.set(person.id, person)
  return [...people.values()].sort((left, right) => left.displayName.localeCompare(right.displayName))
}

export function collectLabels(items: readonly PlaneWorkItem[]): PlaneLabel[] {
  const labels = new Map<string, PlaneLabel>()
  for (const item of items) for (const label of item.labels) labels.set(label.id, label)
  return [...labels.values()].sort((left, right) => left.name.localeCompare(right.name))
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Oct 7", or "Oct 7, 2025" when it is not this year. Empty for null or a malformed date. */
export function formatShortDate(ymd: string | null, thisYear: number = new Date().getFullYear()): string {
  const match = ymd?.match(/^(\d{4})-(\d{2})-(\d{2})$/u)
  if (!match) return ""
  const month = MONTHS[Number(match[2]) - 1]
  if (!month) return ""
  const day = Number(match[3])
  return Number(match[1]) === thisYear ? `${month} ${day}` : `${month} ${day}, ${match[1]}`
}
