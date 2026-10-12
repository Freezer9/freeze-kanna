import { describe, expect, test } from "bun:test"
import type { PlaneState, PlaneWorkItem } from "../../../shared/plane"
import { TIMELINE_DAY_WIDTH, buildTimeline, dayToDate, itemSpan, parseDay } from "./timeline"

const TODO: PlaneState = { id: "s-todo", name: "Todo", color: "#3b82f6", group: "unstarted" }
const DOING: PlaneState = { id: "s-doing", name: "In Progress", color: "#f59e0b", group: "started" }
const DONE: PlaneState = { id: "s-done", name: "Done", color: "#46a758", group: "completed" }

function item(sequenceId: number, overrides: Partial<PlaneWorkItem> = {}): PlaneWorkItem {
  return {
    id: `i-${sequenceId}`,
    sequenceId,
    identifier: `HOR-${sequenceId}`,
    name: `Task ${sequenceId}`,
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

const TODAY = "2026-10-12" // a Monday

describe("parseDay", () => {
  test("counts days from the epoch and rejects anything that is not a real date", () => {
    expect(parseDay("1970-01-01")).toBe(0)
    expect(parseDay("1970-01-02")).toBe(1)
    expect(parseDay("2026-10-12")! - parseDay("2026-10-05")!).toBe(7)
    expect(parseDay("2026-02-30")).toBeNull()
    expect(parseDay("2026-13-01")).toBeNull()
    expect(parseDay("10/12/2026")).toBeNull()
    expect(parseDay(null)).toBeNull()
    expect(dayToDate(parseDay("2026-10-12")!).getUTCDay()).toBe(1)
  })
})

describe("itemSpan", () => {
  test("a single date is a single day, and two dates are the range in either order", () => {
    const day = parseDay("2026-10-14")!
    expect(itemSpan({ startDate: "2026-10-14", targetDate: null })).toEqual({ start: day, end: day })
    expect(itemSpan({ startDate: null, targetDate: "2026-10-14" })).toEqual({ start: day, end: day })
    expect(itemSpan({ startDate: "2026-10-14", targetDate: "2026-10-18" })).toEqual({ start: day, end: day + 4 })
    expect(itemSpan({ startDate: "2026-10-18", targetDate: "2026-10-14" })).toEqual({ start: day, end: day + 4 })
    expect(itemSpan({ startDate: null, targetDate: null })).toBeNull()
    expect(itemSpan({ startDate: "nope", targetDate: null })).toBeNull()
  })
})

describe("buildTimeline", () => {
  const items = [
    item(1, { startDate: "2026-10-12", targetDate: "2026-10-16", state: DOING, assignees: [{ id: "a", displayName: "Ana" }] }),
    item(2, { targetDate: "2026-10-20", state: TODO }),
    item(3, { startDate: "2026-10-01", targetDate: "2026-10-03", state: DONE, assignees: [{ id: "b", displayName: "Bo" }] }),
    item(4, { state: TODO }),
  ]

  test("puts dated items on bars and the rest under undated", () => {
    const timeline = buildTimeline(items, { zoom: "week", groupBy: "state", today: TODAY })
    expect(timeline.undated.map((entry) => entry.sequenceId)).toEqual([4])
    expect(timeline.groups.flatMap((group) => group.rows).map((row) => row.item.sequenceId).sort()).toEqual([1, 2, 3])
  })

  test("x and width come from the day width, with a bar spanning its last day", () => {
    const timeline = buildTimeline(items, { zoom: "week", groupBy: "state", today: TODAY })
    const row = timeline.groups.flatMap((group) => group.rows).find((entry) => entry.item.sequenceId === 1)!
    const dayWidth = TIMELINE_DAY_WIDTH.week
    expect(timeline.dayWidth).toBe(dayWidth)
    expect(row.x).toBe((parseDay("2026-10-12")! - timeline.startDay) * dayWidth)
    expect(row.width).toBe(5 * dayWidth)
    expect(timeline.width).toBe((timeline.endDay - timeline.startDay) * dayWidth)
  })

  test("a single-day item still gets a visible bar at month zoom", () => {
    const timeline = buildTimeline([item(1, { targetDate: "2026-10-20" })], { zoom: "month", groupBy: "state", today: TODAY })
    expect(timeline.groups[0]!.rows[0]!.width).toBeGreaterThanOrEqual(8)
  })

  test("the range starts on a Monday and covers every item and today", () => {
    const timeline = buildTimeline(items, { zoom: "week", groupBy: "state", today: TODAY })
    expect(dayToDate(timeline.startDay).getUTCDay()).toBe(1)
    expect(dayToDate(timeline.endDay).getUTCDay()).toBe(1)
    expect(timeline.startDay).toBeLessThanOrEqual(parseDay("2026-10-01")!)
    expect(timeline.endDay).toBeGreaterThan(parseDay("2026-10-20")!)
    expect(timeline.todayX).toBe((parseDay(TODAY)! - timeline.startDay) * timeline.dayWidth)
  })

  test("week ticks fall on Mondays, month ticks on the first of the month", () => {
    const week = buildTimeline(items, { zoom: "week", groupBy: "state", today: TODAY })
    expect(week.ticks.length).toBeGreaterThan(3)
    expect(week.ticks.every((tick) => dayToDate(tick.day).getUTCDay() === 1)).toBe(true)
    expect(week.ticks[0]!.x).toBe(0)

    const month = buildTimeline(items, { zoom: "month", groupBy: "state", today: TODAY })
    expect(month.ticks.every((tick) => dayToDate(tick.day).getUTCDate() === 1)).toBe(true)
    expect(month.ticks.some((tick) => tick.label === "Oct 2026")).toBe(true)
  })

  test("groups by state group order, and by assignee with Unassigned last", () => {
    const byState = buildTimeline(items, { zoom: "week", groupBy: "state", today: TODAY })
    expect(byState.groups.map((group) => group.label)).toEqual(["Todo", "In Progress", "Done"])
    expect(byState.groups[0]!.color).toBe("#3b82f6")

    const byAssignee = buildTimeline(items, { zoom: "week", groupBy: "assignee", today: TODAY })
    expect(byAssignee.groups.map((group) => group.label)).toEqual(["Ana", "Bo", "Unassigned"])
    expect(byAssignee.groups[2]!.rows.map((row) => row.item.sequenceId)).toEqual([2])
  })

  test("rows in a group run in date order", () => {
    const timeline = buildTimeline([
      item(1, { startDate: "2026-10-20", targetDate: "2026-10-22" }),
      item(2, { startDate: "2026-10-12", targetDate: "2026-10-13" }),
      item(3, { startDate: "2026-10-12", targetDate: "2026-10-12" }),
    ], { zoom: "week", groupBy: "state", today: TODAY })
    expect(timeline.groups[0]!.rows.map((row) => row.item.sequenceId)).toEqual([3, 2, 1])
  })

  test("with nothing dated the range is still drawn around today", () => {
    const timeline = buildTimeline([item(1)], { zoom: "week", groupBy: "state", today: TODAY })
    expect(timeline.groups).toEqual([])
    expect(timeline.undated).toHaveLength(1)
    expect(timeline.todayX).not.toBeNull()
    expect(timeline.endDay).toBeGreaterThan(timeline.startDay)
  })

  test("a bad today leaves out the line without breaking the range", () => {
    const timeline = buildTimeline(items, { zoom: "week", groupBy: "state", today: "garbage" })
    expect(timeline.todayX).toBeNull()
    expect(timeline.groups.length).toBeGreaterThan(0)
  })
})
