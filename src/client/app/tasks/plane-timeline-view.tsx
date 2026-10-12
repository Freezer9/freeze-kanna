import { ChevronRight } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
import type { PlaneWorkItem } from "../../../shared/plane"
import { SegmentedControl } from "../../components/ui/segmented-control"
import { formatShortDate } from "../../lib/plane/board"
import { buildTimeline, type TimelineGroupBy, type TimelineZoom } from "../../lib/plane/timeline"
import { ColorDot } from "./plane-badges"

const LEFT_WIDTH = 240
const ROW_HEIGHT = 28

/** Gridlines for the week zoom: one per week, in a gradient so a row costs no extra elements. */
function weekGrid(dayWidth: number): { backgroundImage: string } {
  const week = dayWidth * 7
  return { backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${week - 1}px, color-mix(in oklab, currentColor 10%, transparent) ${week - 1}px, color-mix(in oklab, currentColor 10%, transparent) ${week}px)` }
}

export function PlaneTimelineView({ items, today, zoom, groupBy, selectedId, onZoomChange, onGroupByChange, onOpen }: {
  items: readonly PlaneWorkItem[]
  today: string
  zoom: TimelineZoom
  groupBy: TimelineGroupBy
  selectedId: string | null
  onZoomChange: (zoom: TimelineZoom) => void
  onGroupByChange: (groupBy: TimelineGroupBy) => void
  onOpen: (item: PlaneWorkItem) => void
}) {
  const timeline = useMemo(() => buildTimeline(items, { zoom, groupBy, today }), [items, zoom, groupBy, today])
  const scroller = useRef<HTMLDivElement>(null)

  // Open on today, not on the oldest bar.
  useEffect(() => {
    const element = scroller.current
    if (element && timeline.todayX !== null) element.scrollLeft = Math.max(0, timeline.todayX - element.clientWidth / 3)
  }, [zoom, timeline.todayX])

  const grid = zoom === "week" ? weekGrid(timeline.dayWidth) : undefined

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>Zoom</span>
        <SegmentedControl<TimelineZoom>
          size="sm"
          value={zoom}
          onValueChange={onZoomChange}
          options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }]}
        />
        <span>Group by</span>
        <SegmentedControl<TimelineGroupBy>
          size="sm"
          value={groupBy}
          onValueChange={onGroupByChange}
          options={[{ value: "state", label: "State" }, { value: "assignee", label: "Assignee" }]}
        />
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <div style={{ width: LEFT_WIDTH + timeline.width }}>
          <div className="sticky top-0 z-20 flex h-8 border-b border-border bg-background text-xs text-muted-foreground">
            <div className="sticky left-0 z-30 shrink-0 border-r border-border bg-background px-3 py-1.5" style={{ width: LEFT_WIDTH }}>Task</div>
            <div className="relative" style={{ width: timeline.width }}>
              {timeline.ticks.map((tick) => (
                <span
                  key={tick.day}
                  className={tick.major ? "absolute top-0 h-full border-l border-border pl-1 pt-1.5 font-medium text-foreground" : "absolute top-0 h-full border-l border-border/60 pl-1 pt-1.5"}
                  style={{ left: tick.x }}
                >
                  {tick.label}
                </span>
              ))}
              {timeline.todayX !== null ? <span aria-hidden className="absolute top-0 h-full w-px bg-red-500" style={{ left: timeline.todayX }} /> : null}
            </div>
          </div>

          {timeline.groups.map((group) => (
            <div key={group.key}>
              <div className="flex border-b border-border bg-muted/40" style={{ height: ROW_HEIGHT }}>
                <div className="sticky left-0 z-10 flex shrink-0 items-center gap-2 bg-muted px-3 text-xs font-medium" style={{ width: LEFT_WIDTH }}>
                  {group.color ? <ColorDot color={group.color} /> : null}
                  <span className="truncate">{group.label}</span>
                  <span className="text-muted-foreground">{group.rows.length}</span>
                </div>
              </div>
              {group.rows.map((row) => (
                <div key={row.item.id} className="flex border-b border-border/50 text-muted-foreground" style={{ height: ROW_HEIGHT }}>
                  <button
                    type="button"
                    onClick={() => onOpen(row.item)}
                    aria-current={row.item.id === selectedId ? "true" : undefined}
                    className="sticky left-0 z-10 flex shrink-0 items-center gap-2 border-r border-border bg-background px-3 text-left text-xs text-foreground hover:bg-muted aria-[current=true]:bg-muted"
                    style={{ width: LEFT_WIDTH }}
                  >
                    <span className="shrink-0 tabular-nums text-muted-foreground">{row.item.identifier}</span>
                    <span className="truncate">{row.item.name}</span>
                  </button>
                  <div className="relative" style={{ width: timeline.width, ...grid }}>
                    {timeline.todayX !== null ? <span aria-hidden className="absolute top-0 h-full w-px bg-red-500/50" style={{ left: timeline.todayX }} /> : null}
                    <button
                      type="button"
                      onClick={() => onOpen(row.item)}
                      title={`${row.item.identifier} ${row.item.name}`}
                      aria-label={`${row.item.identifier} ${row.item.name}`}
                      className="absolute top-1.5 h-4 rounded-sm opacity-90 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ left: row.x, width: row.width, backgroundColor: row.item.state.color }}
                    />
                    <span className="pointer-events-none absolute top-1.5 whitespace-nowrap text-xs leading-4" style={{ left: row.x + row.width + 6 }}>
                      {row.item.name}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {timeline.undated.length > 0 ? (
        <details className="group max-h-56 shrink-0 overflow-y-auto border-t border-border">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            No dates ({timeline.undated.length})
          </summary>
          <div>
            {timeline.undated.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpen(item)}
                className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs hover:bg-muted"
              >
                <ColorDot color={item.state.color} />
                <span className="shrink-0 tabular-nums text-muted-foreground">{item.identifier}</span>
                <span className="truncate">{item.name}</span>
                {item.createdAt ? <span className="ml-auto shrink-0 text-muted-foreground">{formatShortDate(item.createdAt.slice(0, 10))}</span> : null}
              </button>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )
}
