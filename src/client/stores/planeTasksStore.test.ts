import { beforeEach, describe, expect, test } from "bun:test"
import { EMPTY_PLANE_FILTERS } from "../lib/plane/board"
import {
  DEFAULT_PLANE_TASKS_VIEW,
  PLANE_TASKS_STORE_VERSION,
  parsePlaneTasksView,
  partializePlaneTasks,
  sanitizePersistedPlaneTasks,
  selectProjectFilters,
  usePlaneTasksStore,
} from "./planeTasksStore"

beforeEach(() => {
  usePlaneTasksStore.setState({
    view: DEFAULT_PLANE_TASKS_VIEW,
    timelineZoom: "week",
    timelineGroupBy: "state",
    filtersByProject: {},
  })
})

describe("planeTasksStore", () => {
  test("defaults to the board, a weekly timeline grouped by state, and no filters", () => {
    const state = usePlaneTasksStore.getState()
    expect(state.view).toBe("board")
    expect(state.timelineZoom).toBe("week")
    expect(state.timelineGroupBy).toBe("state")
    expect(selectProjectFilters(state, "p1")).toBe(EMPTY_PLANE_FILTERS)
  })

  test("remembers the view and the timeline options", () => {
    const { setView, setTimelineZoom, setTimelineGroupBy } = usePlaneTasksStore.getState()
    setView("timeline")
    setTimelineZoom("month")
    setTimelineGroupBy("assignee")
    const state = usePlaneTasksStore.getState()
    expect([state.view, state.timelineZoom, state.timelineGroupBy]).toEqual(["timeline", "month", "assignee"])
  })

  test("filters are per project, merge patches, and reset to nothing", () => {
    const { setFilters, resetFilters } = usePlaneTasksStore.getState()
    setFilters("p1", { priorities: ["high"] })
    setFilters("p1", { stateGroups: ["started"] })
    setFilters("p2", { query: "login" })

    const state = usePlaneTasksStore.getState()
    expect(selectProjectFilters(state, "p1")).toEqual({ ...EMPTY_PLANE_FILTERS, priorities: ["high"], stateGroups: ["started"] })
    expect(selectProjectFilters(state, "p2").query).toBe("login")
    expect(selectProjectFilters(state, "p3")).toBe(EMPTY_PLANE_FILTERS)

    resetFilters("p1")
    expect(selectProjectFilters(usePlaneTasksStore.getState(), "p1")).toBe(EMPTY_PLANE_FILTERS)
    expect(selectProjectFilters(usePlaneTasksStore.getState(), "p2").query).toBe("login")
  })

  test("persists the choices but not the search text, and nothing fetched", () => {
    const { setView, setFilters } = usePlaneTasksStore.getState()
    setView("list")
    setFilters("p1", { query: "login", labelIds: ["l1"] })

    const persisted = partializePlaneTasks(usePlaneTasksStore.getState()) as unknown as Record<string, unknown>
    expect(Object.keys(persisted).sort()).toEqual(["filtersByProject", "timelineGroupBy", "timelineZoom", "view"])
    expect(persisted.view).toBe("list")
    expect((persisted.filtersByProject as Record<string, { query: string; labelIds: string[] }>).p1).toMatchObject({ query: "", labelIds: ["l1"] })
    expect(PLANE_TASKS_STORE_VERSION).toBe(1)
  })
})

describe("sanitizePersistedPlaneTasks", () => {
  test("falls back to the defaults for anything that is not an object", () => {
    for (const value of [null, undefined, 42, "x", []]) {
      expect(sanitizePersistedPlaneTasks(value)).toEqual({ view: "board", timelineZoom: "week", timelineGroupBy: "state", filtersByProject: {} })
    }
  })

  test("keeps good values and drops bad ones field by field", () => {
    const result = sanitizePersistedPlaneTasks({
      view: "timeline",
      timelineZoom: "month",
      timelineGroupBy: "nonsense",
      filtersByProject: {
        p1: { query: "left over", stateGroups: ["started", "bogus", 7], priorities: ["urgent", "x"], assigneeIds: ["a", 1], labelIds: "no" },
        p2: "broken",
      },
    })
    expect(result.view).toBe("timeline")
    expect(result.timelineZoom).toBe("month")
    expect(result.timelineGroupBy).toBe("state")
    expect(result.filtersByProject.p1).toEqual({ query: "", stateGroups: ["started"], priorities: ["urgent"], assigneeIds: ["a"], labelIds: [] })
    expect(result.filtersByProject.p2).toEqual(EMPTY_PLANE_FILTERS)
  })

  test("an unknown view name is the default", () => {
    expect(sanitizePersistedPlaneTasks({ view: "gantt" }).view).toBe("board")
  })
})

describe("parsePlaneTasksView", () => {
  test("accepts the three views and nothing else", () => {
    expect(parsePlaneTasksView("list")).toBe("list")
    expect(parsePlaneTasksView("board")).toBe("board")
    expect(parsePlaneTasksView("timeline")).toBe("timeline")
    expect(parsePlaneTasksView("gantt")).toBeNull()
    expect(parsePlaneTasksView(null)).toBeNull()
    expect(parsePlaneTasksView(undefined)).toBeNull()
  })
})
