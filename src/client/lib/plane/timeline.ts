import type { PlaneWorkItem } from "../../../shared/plane"
import { priorityRank, stateGroupRank } from "./board"

const MS_PER_DAY = 86_400_000
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export type TimelineZoom = "week" | "month"
export type TimelineGroupBy = "state" | "assignee"

/** Pixels per day. */
export const TIMELINE_DAY_WIDTH: Record<TimelineZoom, number> = { week: 28, month: 10 }

/** The shortest a bar is drawn, so a one-day item stays a visible mark at month zoom. */
const MIN_BAR_WIDTH = 8

/** Days since 1970-01-01 (UTC) for a `YYYY-MM-DD` date, or null when it is not a real date. */
export function parseDay(ymd: string | null | undefined): number | null {
  const match = ymd?.match(/^(\d{4})-(\d{2})-(\d{2})$/u)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const time = Date.UTC(year, month - 1, day)
  const date = new Date(time)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return Math.round(time / MS_PER_DAY)
}

export function dayToDate(day: number): Date {
  return new Date(day * MS_PER_DAY)
}

/** 0 is Sunday. */
function weekday(day: number): number {
  return (((day + 4) % 7) + 7) % 7
}

function startOfWeek(day: number): number {
  return day - ((weekday(day) + 6) % 7)
}

function startOfMonth(day: number): number {
  const date = dayToDate(day)
  return Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / MS_PER_DAY)
}

function addMonths(day: number, months: number): number {
  const date = dayToDate(day)
  return Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1) / MS_PER_DAY)
}

export interface TimelineSpan {
  /** The first day, inclusive. */
  start: number
  /** The last day, inclusive. */
  end: number
}

/**
 * The days an item covers. With one date it is that single day; with both it is
 * the range, whichever order they were entered in. Null with neither (or when
 * a date is malformed).
 */
export function itemSpan(item: Pick<PlaneWorkItem, "startDate" | "targetDate">): TimelineSpan | null {
  const start = parseDay(item.startDate)
  const end = parseDay(item.targetDate)
  if (start === null && end === null) return null
  const first = start ?? end!
  const last = end ?? start!
  return first <= last ? { start: first, end: last } : { start: last, end: first }
}

export interface TimelineRow {
  item: PlaneWorkItem
  span: TimelineSpan
  /** Left edge, in pixels from the start of the range. */
  x: number
  width: number
}

export interface TimelineGroup {
  key: string
  label: string
  /** The state's colour when grouped by state. */
  color: string | null
  rows: TimelineRow[]
}

export interface TimelineTick {
  day: number
  x: number
  label: string
  /** A month (or year) boundary rather than a plain week line. */
  major: boolean
}

export interface Timeline {
  startDay: number
  /** One past the last day drawn. */
  endDay: number
  dayWidth: number
  width: number
  ticks: TimelineTick[]
  groups: TimelineGroup[]
  /** Items with no date at all. */
  undated: PlaneWorkItem[]
  /** Where the today line goes, or null when today is outside the range. */
  todayX: number | null
}

function formatTick(day: number, zoom: TimelineZoom): string {
  const date = dayToDate(day)
  return zoom === "week"
    ? `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
    : `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

function buildTicks(startDay: number, endDay: number, dayWidth: number, zoom: TimelineZoom): TimelineTick[] {
  const ticks: TimelineTick[] = []
  if (zoom === "week") {
    for (let day = startOfWeek(startDay); day < endDay; day += 7) {
      if (day < startDay) continue
      ticks.push({ day, x: (day - startDay) * dayWidth, label: formatTick(day, zoom), major: dayToDate(day).getUTCDate() <= 7 })
    }
    return ticks
  }
  for (let day = startOfMonth(startDay); day < endDay; day = addMonths(day, 1)) {
    if (day < startDay) continue
    ticks.push({ day, x: (day - startDay) * dayWidth, label: formatTick(day, zoom), major: dayToDate(day).getUTCMonth() === 0 })
  }
  return ticks
}

function compareRows(left: TimelineRow, right: TimelineRow): number {
  return left.span.start - right.span.start
    || left.span.end - right.span.end
    || priorityRank(left.item.priority) - priorityRank(right.item.priority)
    || left.item.sequenceId - right.item.sequenceId
}

export function buildTimeline(
  items: readonly PlaneWorkItem[],
  options: { zoom: TimelineZoom; groupBy: TimelineGroupBy; today: string },
): Timeline {
  const { zoom, groupBy } = options
  const dayWidth = TIMELINE_DAY_WIDTH[zoom]
  const todayDay = parseDay(options.today)

  const dated: Array<{ item: PlaneWorkItem; span: TimelineSpan }> = []
  const undated: PlaneWorkItem[] = []
  for (const item of items) {
    const span = itemSpan(item)
    if (span) dated.push({ item, span })
    else undated.push(item)
  }

  let first = todayDay ?? 0
  let last = todayDay ?? 0
  if (dated.length > 0) {
    first = Math.min(...dated.map((entry) => entry.span.start), ...(todayDay === null ? [] : [todayDay]))
    last = Math.max(...dated.map((entry) => entry.span.end), ...(todayDay === null ? [] : [todayDay]))
  }
  // A little room either side, then whole weeks (or months) so the first and last tick are complete.
  const startDay = zoom === "week" ? startOfWeek(first - 7) : startOfMonth(first - 7)
  const rawEnd = last + 14
  const endDay = zoom === "week" ? startOfWeek(rawEnd) + 7 : addMonths(startOfMonth(rawEnd), 1)

  const groupsByKey = new Map<string, TimelineGroup>()
  const groupOrder = new Map<string, number>()
  for (const entry of dated) {
    const person = entry.item.assignees[0]
    const key = groupBy === "state" ? entry.item.state.id : person?.id ?? "__unassigned__"
    let group = groupsByKey.get(key)
    if (!group) {
      group = groupBy === "state"
        ? { key, label: entry.item.state.name, color: entry.item.state.color, rows: [] }
        : { key, label: person?.displayName ?? "Unassigned", color: null, rows: [] }
      groupsByKey.set(key, group)
      groupOrder.set(key, groupBy === "state" ? stateGroupRank(entry.item.state.group) : person ? 0 : 1)
    }
    group.rows.push({
      item: entry.item,
      span: entry.span,
      x: (entry.span.start - startDay) * dayWidth,
      width: Math.max(MIN_BAR_WIDTH, (entry.span.end - entry.span.start + 1) * dayWidth),
    })
  }

  const groups = [...groupsByKey.values()].sort((left, right) =>
    (groupOrder.get(left.key) ?? 0) - (groupOrder.get(right.key) ?? 0) || left.label.localeCompare(right.label))
  for (const group of groups) group.rows.sort(compareRows)

  return {
    startDay,
    endDay,
    dayWidth,
    width: (endDay - startDay) * dayWidth,
    ticks: buildTicks(startDay, endDay, dayWidth, zoom),
    groups,
    undated,
    todayX: todayDay !== null && todayDay >= startDay && todayDay < endDay ? (todayDay - startDay) * dayWidth : null,
  }
}
