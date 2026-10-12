import { describe, expect, test } from "bun:test"
import type { PlaneState, PlaneWorkItem } from "../../../shared/plane"
import {
  EMPTY_PLANE_FILTERS,
  UNASSIGNED_FILTER_ID,
  buildBoardColumns,
  collectLabels,
  collectPeople,
  filterItems,
  formatShortDate,
  hasActiveFilters,
  initials,
  isOverdue,
  sortItems,
  todayYmd,
} from "./board"

const BACKLOG: PlaneState = { id: "s-backlog", name: "Backlog", color: "#999999", group: "backlog" }
const TODO: PlaneState = { id: "s-todo", name: "Todo", color: "#3b82f6", group: "unstarted" }
const DOING: PlaneState = { id: "s-doing", name: "In Progress", color: "#f59e0b", group: "started" }
const REVIEW: PlaneState = { id: "s-review", name: "In Review", color: "#a855f7", group: "started" }
const DONE: PlaneState = { id: "s-done", name: "Done", color: "#46a758", group: "completed" }
const CANCELLED: PlaneState = { id: "s-cancelled", name: "Cancelled", color: "#ef4444", group: "cancelled" }

function item(overrides: Partial<PlaneWorkItem> & { sequenceId: number }): PlaneWorkItem {
  return {
    id: `i-${overrides.sequenceId}`,
    identifier: `HOR-${overrides.sequenceId}`,
    name: `Task ${overrides.sequenceId}`,
    priority: "none",
    state: TODO,
    labels: [],
    assignees: [],
    startDate: null,
    targetDate: null,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    completedAt: null,
    parentId: null,
    url: "https://plane.example/x",
    ...overrides,
  }
}

describe("filterItems", () => {
  const items = [
    item({ sequenceId: 1, name: "Fix login redirect", priority: "high", state: DOING, assignees: [{ id: "a", displayName: "Ana" }], labels: [{ id: "l1", name: "Bug", color: "#f00" }] }),
    item({ sequenceId: 2, name: "Write docs", priority: "low", state: DONE }),
    item({ sequenceId: 3, name: "Login page polish", priority: "high", state: TODO, assignees: [{ id: "b", displayName: "Bo" }] }),
  ]

  test("no filters keeps everything, in order", () => {
    expect(filterItems(items, EMPTY_PLANE_FILTERS).map((entry) => entry.sequenceId)).toEqual([1, 2, 3])
    expect(hasActiveFilters(EMPTY_PLANE_FILTERS)).toBe(false)
  })

  test("the query wants every word, in any order, in the title or the identifier", () => {
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, query: "login" }).map((entry) => entry.sequenceId)).toEqual([1, 3])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, query: "redirect LOGIN" }).map((entry) => entry.sequenceId)).toEqual([1])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, query: "hor-2" }).map((entry) => entry.sequenceId)).toEqual([2])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, query: "zzz" })).toEqual([])
  })

  test("state group, priority, assignee and label filters combine", () => {
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, priorities: ["high"] }).map((entry) => entry.sequenceId)).toEqual([1, 3])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, priorities: ["high"], stateGroups: ["started"] }).map((entry) => entry.sequenceId)).toEqual([1])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, assigneeIds: ["b"] }).map((entry) => entry.sequenceId)).toEqual([3])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, assigneeIds: [UNASSIGNED_FILTER_ID] }).map((entry) => entry.sequenceId)).toEqual([2])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, assigneeIds: ["a", UNASSIGNED_FILTER_ID] }).map((entry) => entry.sequenceId)).toEqual([1, 2])
    expect(filterItems(items, { ...EMPTY_PLANE_FILTERS, labelIds: ["l1"] }).map((entry) => entry.sequenceId)).toEqual([1])
    expect(hasActiveFilters({ ...EMPTY_PLANE_FILTERS, query: "  " })).toBe(false)
    expect(hasActiveFilters({ ...EMPTY_PLANE_FILTERS, labelIds: ["l1"] })).toBe(true)
  })
})

describe("sortItems", () => {
  test("orders by state group, then priority, then the newest number", () => {
    const sorted = sortItems([
      item({ sequenceId: 1, state: DONE, priority: "urgent" }),
      item({ sequenceId: 2, state: DOING, priority: "low" }),
      item({ sequenceId: 3, state: DOING, priority: "high" }),
      item({ sequenceId: 4, state: DOING, priority: "high" }),
      item({ sequenceId: 5, state: BACKLOG, priority: "none" }),
    ])
    expect(sorted.map((entry) => entry.sequenceId)).toEqual([5, 4, 3, 2, 1])
  })

  test("does not change the array it is given", () => {
    const input = [item({ sequenceId: 1, state: DONE }), item({ sequenceId: 2, state: BACKLOG })]
    sortItems(input)
    expect(input.map((entry) => entry.sequenceId)).toEqual([1, 2])
  })
})

describe("buildBoardColumns", () => {
  test("groups the columns by state group and keeps the server's order inside a group", () => {
    const columns = buildBoardColumns([DONE, REVIEW, TODO, DOING, BACKLOG, CANCELLED], [])
    expect(columns.map((column) => column.state.name)).toEqual(["Backlog", "Todo", "In Review", "In Progress", "Done", "Cancelled"])
  })

  test("puts each item in its state's column, urgent first and newest first", () => {
    const columns = buildBoardColumns([TODO, DOING], [
      item({ sequenceId: 1, state: TODO, priority: "low" }),
      item({ sequenceId: 2, state: TODO, priority: "urgent" }),
      item({ sequenceId: 3, state: TODO, priority: "low" }),
      item({ sequenceId: 4, state: DOING }),
    ])
    expect(columns[0]!.items.map((entry) => entry.sequenceId)).toEqual([2, 3, 1])
    expect(columns[1]!.items.map((entry) => entry.sequenceId)).toEqual([4])
  })

  test("gives a state only an item names its own column", () => {
    const columns = buildBoardColumns([TODO], [item({ sequenceId: 1, state: REVIEW })])
    expect(columns.map((column) => column.state.name)).toEqual(["Todo", "In Review"])
    expect(columns[1]!.items).toHaveLength(1)
  })

  test("keeps empty columns", () => {
    expect(buildBoardColumns([TODO, DONE], []).every((column) => column.items.length === 0)).toBe(true)
  })
})

describe("isOverdue", () => {
  test("is a past target date on unfinished work only", () => {
    expect(isOverdue({ targetDate: "2026-10-01", state: DOING }, "2026-10-12")).toBe(true)
    expect(isOverdue({ targetDate: "2026-10-12", state: DOING }, "2026-10-12")).toBe(false)
    expect(isOverdue({ targetDate: "2026-10-01", state: DONE }, "2026-10-12")).toBe(false)
    expect(isOverdue({ targetDate: "2026-10-01", state: CANCELLED }, "2026-10-12")).toBe(false)
    expect(isOverdue({ targetDate: null, state: DOING }, "2026-10-12")).toBe(false)
  })
})

describe("small helpers", () => {
  test("todayYmd uses the local calendar day", () => {
    expect(todayYmd(new Date(2026, 9, 5, 23, 59))).toBe("2026-10-05")
    expect(todayYmd(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01")
  })

  test("initials take the first and last word", () => {
    expect(initials("Freeze")).toBe("F")
    expect(initials("Ana Maria Costa")).toBe("AC")
    expect(initials("  ")).toBe("?")
  })

  test("people and labels are unique and sorted by name", () => {
    const items = [
      item({ sequenceId: 1, assignees: [{ id: "b", displayName: "Bo" }, { id: "a", displayName: "Ana" }], labels: [{ id: "x", name: "Zeta", color: "#000" }] }),
      item({ sequenceId: 2, assignees: [{ id: "a", displayName: "Ana" }], labels: [{ id: "y", name: "Alpha", color: "#000" }, { id: "x", name: "Zeta", color: "#000" }] }),
    ]
    expect(collectPeople(items).map((person) => person.displayName)).toEqual(["Ana", "Bo"])
    expect(collectLabels(items).map((label) => label.name)).toEqual(["Alpha", "Zeta"])
  })

  test("short dates drop the year only for this year", () => {
    expect(formatShortDate("2026-10-07", 2026)).toBe("Oct 7")
    expect(formatShortDate("2025-01-15", 2026)).toBe("Jan 15, 2025")
    expect(formatShortDate(null)).toBe("")
    expect(formatShortDate("2026-13-01", 2026)).toBe("")
    expect(formatShortDate("garbage")).toBe("")
  })
})
