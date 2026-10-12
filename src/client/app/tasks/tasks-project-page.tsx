import { ArrowLeft, ChartGantt, ExternalLink, RefreshCw, SquareKanban, Table } from "lucide-react"
import { useCallback, useMemo } from "react"
import { useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom"
import type { PlaneProjectBoard, PlaneWorkItem, PlaneWorkItemDetail } from "../../../shared/plane"
import { buttonVariants, Button } from "../../components/ui/button"
import { SegmentedControl } from "../../components/ui/segmented-control"
import { collectLabels, collectPeople, filterItems, hasActiveFilters, todayYmd, type PlaneFilters } from "../../lib/plane/board"
import { safeUrl } from "../../lib/plane/html"
import { formatAge, planeProjectUrl } from "../../lib/plane/projects"
import { cn } from "../../lib/utils"
import { parsePlaneTasksView, selectProjectFilters, usePlaneTasksStore, type PlaneTasksView } from "../../stores/planeTasksStore"
import type { KannaState } from "../useKannaState"
import { PlaneBoardView } from "./plane-board-view"
import { PlaneDetailPanel } from "./plane-detail-panel"
import { PlaneFilterBar } from "./plane-filter-bar"
import { PlaneListView } from "./plane-list-view"
import { PlaneEmptyState, PlaneErrorState, SkeletonRows, TasksShell } from "./plane-states"
import { PlaneTimelineView } from "./plane-timeline-view"
import { useNow, usePlaneCommand } from "./use-plane"

const VIEW_OPTIONS = [
  { value: "list", label: "List", icon: Table },
  { value: "board", label: "Board", icon: SquareKanban },
  { value: "timeline", label: "Timeline", icon: ChartGantt },
] as const

export function TasksProjectPage() {
  const state = useOutletContext<KannaState>()
  const navigate = useNavigate()
  const { projectId = "" } = useParams()
  const [params, setParams] = useSearchParams()

  const storedView = usePlaneTasksStore((store) => store.view)
  const setStoredView = usePlaneTasksStore((store) => store.setView)
  const zoom = usePlaneTasksStore((store) => store.timelineZoom)
  const groupBy = usePlaneTasksStore((store) => store.timelineGroupBy)
  const setZoom = usePlaneTasksStore((store) => store.setTimelineZoom)
  const setGroupBy = usePlaneTasksStore((store) => store.setTimelineGroupBy)
  const filters = usePlaneTasksStore((store) => selectProjectFilters(store, projectId))
  const setFilters = usePlaneTasksStore((store) => store.setFilters)
  const resetFilters = usePlaneTasksStore((store) => store.resetFilters)

  const view: PlaneTasksView = parsePlaneTasksView(params.get("view")) ?? storedView
  const itemId = params.get("item")

  const board = usePlaneCommand<PlaneProjectBoard>(
    state.socket,
    projectId ? `board:${projectId}` : null,
    (force) => ({ type: "plane.getProjectBoard", projectId, force }),
  )
  const detail = usePlaneCommand<PlaneWorkItemDetail>(
    state.socket,
    projectId && itemId ? `item:${projectId}:${itemId}` : null,
    () => ({ type: "plane.getWorkItem", projectId, itemId: itemId ?? "" }),
  )

  const now = useNow()
  const today = todayYmd()
  const data = board.data
  const allItems = data?.items ?? []
  const items = useMemo(() => filterItems(allItems, filters), [allItems, filters])
  const people = useMemo(() => collectPeople(allItems), [allItems])
  const labels = useMemo(() => collectLabels(allItems), [allItems])
  const openedItem = itemId ? allItems.find((item) => item.id === itemId) ?? null : null

  const changeView = useCallback((next: PlaneTasksView) => {
    setStoredView(next)
    setParams((previous) => {
      const copy = new URLSearchParams(previous)
      copy.set("view", next)
      return copy
    }, { replace: true })
  }, [setParams, setStoredView])

  const openItem = useCallback((item: PlaneWorkItem) => {
    setParams((previous) => {
      const copy = new URLSearchParams(previous)
      copy.set("item", item.id)
      return copy
    })
  }, [setParams])

  const closeItem = useCallback(() => {
    setParams((previous) => {
      const copy = new URLSearchParams(previous)
      copy.delete("item")
      return copy
    }, { replace: true })
  }, [setParams])

  const openSettings = useCallback(() => navigate("/settings/plane"), [navigate])
  const projectHref = safeUrl(planeProjectUrl(allItems, projectId) ?? undefined)
  const age = formatAge(board.fetchedAt, now)
  const filtered = hasActiveFilters(filters)

  return (
    <TasksShell>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <Button type="button" variant="ghost" size="icon" aria-label="Back to projects" onClick={() => navigate("/tasks")}>
          <ArrowLeft className="size-4" />
        </Button>
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="truncate text-sm font-medium">{data?.project.name ?? "Project"}</h1>
          {data ? <span className="shrink-0 rounded border border-border px-1 text-[10px] font-medium text-muted-foreground">{data.project.identifier}</span> : null}
          {data ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {filtered ? `${items.length} of ${allItems.length}` : allItems.length} tasks
            </span>
          ) : null}
        </div>
        <SegmentedControl<PlaneTasksView> size="sm" value={view} onValueChange={changeView} options={[...VIEW_OPTIONS]} className="ml-auto" />
        <div className="flex items-center gap-1">
          {age ? <span className="hidden text-xs text-muted-foreground sm:inline">Updated {age}</span> : null}
          <Button type="button" variant="ghost" size="icon" title="Refresh from Plane" aria-label="Refresh from Plane" disabled={board.loading} onClick={board.refresh}>
            <RefreshCw className={cn("size-4", board.loading && "animate-spin")} />
          </Button>
          {projectHref ? (
            <a href={projectHref} target="_blank" rel="noopener noreferrer" title="Open in Plane" aria-label="Open in Plane" className={cn(buttonVariants({ variant: "ghost", size: "icon" }))}>
              <ExternalLink className="size-4" />
            </a>
          ) : null}
        </div>
      </div>

      {data ? (
        <PlaneFilterBar
          filters={filters}
          people={people}
          labels={labels}
          onChange={(patch: Partial<PlaneFilters>) => setFilters(projectId, patch)}
          onReset={() => resetFilters(projectId)}
        />
      ) : null}
      {data?.truncated ? (
        <p className="border-b border-border bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground">
          Showing the first {allItems.length.toLocaleString()} tasks. This project has more; the rest are in Plane.
        </p>
      ) : null}
      {board.error && data ? <p className="border-b border-border px-4 py-1.5 text-xs text-destructive">{board.error}</p> : null}

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!data && board.error ? (
            <PlaneErrorState message={board.error} onRetry={board.refresh} onOpenSettings={openSettings} />
          ) : !data ? (
            <SkeletonRows count={8} />
          ) : items.length === 0 && view !== "timeline" ? (
            <PlaneEmptyState
              icon={Table}
              title={filtered ? "No task matches these filters" : "No tasks in this project"}
              hint={filtered ? "Clear a filter to see more." : undefined}
            />
          ) : view === "list" ? (
            <PlaneListView items={items} today={today} selectedId={itemId} onOpen={openItem} />
          ) : view === "board" ? (
            <PlaneBoardView states={data.states} items={items} today={today} selectedId={itemId} onOpen={openItem} />
          ) : (
            <PlaneTimelineView
              items={items}
              today={today}
              zoom={zoom}
              groupBy={groupBy}
              selectedId={itemId}
              onZoomChange={setZoom}
              onGroupByChange={setGroupBy}
              onOpen={openItem}
            />
          )}
        </div>
        {itemId ? (
          <PlaneDetailPanel
            item={openedItem}
            detail={detail.data}
            loading={detail.loading}
            error={detail.error}
            boardItems={allItems}
            onOpen={openItem}
            onClose={closeItem}
            onRetry={detail.refresh}
            onOpenSettings={openSettings}
          />
        ) : null}
      </div>
    </TasksShell>
  )
}
