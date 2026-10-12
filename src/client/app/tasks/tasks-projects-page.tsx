import { ListTodo, RefreshCw, Search } from "lucide-react"
import { useMemo, useState } from "react"
import { useNavigate, useOutletContext } from "react-router-dom"
import type { PlaneListProjectsResult, PlaneProjectSummary } from "../../../shared/plane"
import { Button } from "../../components/ui/button"
import { Input } from "../../components/ui/input"
import { Skeleton } from "../../components/ui/skeleton"
import { filterProjects, formatAge, projectGlyph } from "../../lib/plane/projects"
import { cn } from "../../lib/utils"
import type { KannaState } from "../useKannaState"
import { PlaneEmptyState, PlaneErrorState, TasksShell } from "./plane-states"
import { useNow, usePlaneCommand } from "./use-plane"

export function PlaneProjectCard({ project, onOpen }: { project: PlaneProjectSummary; onOpen: (project: PlaneProjectSummary) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(project)}
      className="group flex w-full items-start gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-base font-medium text-muted-foreground group-hover:bg-background">
        {projectGlyph(project)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{project.name}</span>
          <span className="shrink-0 rounded border border-border px-1 text-[10px] font-medium text-muted-foreground">{project.identifier}</span>
        </span>
        {project.description ? (
          <span className="line-clamp-2 text-xs text-muted-foreground">{project.description}</span>
        ) : (
          <span className="text-xs text-muted-foreground/60">No description</span>
        )}
      </span>
    </button>
  )
}

export function TasksProjectsPage() {
  const state = useOutletContext<KannaState>()
  const navigate = useNavigate()
  const request = usePlaneCommand<PlaneListProjectsResult>(state.socket, "projects", (force) => ({ type: "plane.listProjects", force }))
  const [query, setQuery] = useState("")
  const now = useNow()

  const projects = useMemo(() => filterProjects(request.data?.projects ?? [], query), [request.data, query])
  const age = formatAge(request.fetchedAt, now)

  return (
    <TasksShell>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <ListTodo className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="text-sm font-medium">Tasks</h1>
          <span className="truncate text-xs text-muted-foreground">Choose a Plane project</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
              type="search"
              autoComplete="off"
              className="h-8 w-48 pl-8 text-sm"
            />
          </div>
          {age ? <span className="hidden text-xs text-muted-foreground sm:inline">Updated {age}</span> : null}
          <Button type="button" variant="ghost" size="icon" title="Refresh from Plane" aria-label="Refresh from Plane" disabled={request.loading} onClick={request.refresh}>
            <RefreshCw className={cn("size-4", request.loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {request.error && !request.data ? (
          <PlaneErrorState message={request.error} onRetry={request.refresh} onOpenSettings={() => navigate("/settings/plane")} />
        ) : !request.data ? (
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading projects">
            {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-[74px] w-full rounded-xl" />)}
          </div>
        ) : projects.length === 0 ? (
          <PlaneEmptyState
            icon={ListTodo}
            title={query.trim() ? "No project matches your search" : "No projects in this workspace"}
            hint={query.trim() ? undefined : "Projects you can see in Plane show up here."}
          />
        ) : (
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {request.error ? <p className="col-span-full text-xs text-destructive">{request.error}</p> : null}
            {projects.map((project) => (
              <PlaneProjectCard key={project.id} project={project} onOpen={(entry) => navigate(`/tasks/${entry.id}`)} />
            ))}
          </div>
        )}
      </div>
    </TasksShell>
  )
}
