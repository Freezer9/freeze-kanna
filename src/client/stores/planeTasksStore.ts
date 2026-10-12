import { create } from "zustand"
import { persist } from "zustand/middleware"
import { PLANE_STATE_GROUP_ORDER, type PlanePriority } from "../../shared/plane"
import { EMPTY_PLANE_FILTERS, PRIORITY_ORDER, type PlaneFilters } from "../lib/plane/board"
import type { TimelineGroupBy, TimelineZoom } from "../lib/plane/timeline"

export type PlaneTasksView = "list" | "board" | "timeline"

export const PLANE_TASKS_VIEWS: readonly PlaneTasksView[] = ["list", "board", "timeline"]
export const DEFAULT_PLANE_TASKS_VIEW: PlaneTasksView = "board"

/** A `?view=` value, or null when it is missing or not one of the views. */
export function parsePlaneTasksView(value: string | null | undefined): PlaneTasksView | null {
  return PLANE_TASKS_VIEWS.find((view) => view === value) ?? null
}

interface PlaneTasksState {
  /** The view a project opens in when its URL names none. */
  view: PlaneTasksView
  timelineZoom: TimelineZoom
  timelineGroupBy: TimelineGroupBy
  filtersByProject: Record<string, PlaneFilters>
  setView: (view: PlaneTasksView) => void
  setTimelineZoom: (zoom: TimelineZoom) => void
  setTimelineGroupBy: (groupBy: TimelineGroupBy) => void
  setFilters: (projectId: string, patch: Partial<PlaneFilters>) => void
  resetFilters: (projectId: string) => void
}

type PersistedPlaneTasks = Pick<PlaneTasksState, "view" | "timelineZoom" | "timelineGroupBy" | "filtersByProject">

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []
}

function sanitizeFilters(value: unknown): PlaneFilters {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  return {
    // What was typed in the search box is not carried to the next visit.
    query: "",
    stateGroups: stringArray(source.stateGroups).filter((group): group is PlaneFilters["stateGroups"][number] => (PLANE_STATE_GROUP_ORDER as readonly string[]).includes(group)),
    priorities: stringArray(source.priorities).filter((priority): priority is PlanePriority => (PRIORITY_ORDER as readonly string[]).includes(priority)),
    assigneeIds: stringArray(source.assigneeIds),
    labelIds: stringArray(source.labelIds),
  }
}

/** Reads what localStorage held, tolerating anything: a hand-edited or older value falls back to the defaults. */
export function sanitizePersistedPlaneTasks(value: unknown): PersistedPlaneTasks {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  const filtersByProject: Record<string, PlaneFilters> = {}
  if (source.filtersByProject && typeof source.filtersByProject === "object") {
    for (const [projectId, filters] of Object.entries(source.filtersByProject as Record<string, unknown>)) {
      filtersByProject[projectId] = sanitizeFilters(filters)
    }
  }
  return {
    view: parsePlaneTasksView(typeof source.view === "string" ? source.view : null) ?? DEFAULT_PLANE_TASKS_VIEW,
    timelineZoom: source.timelineZoom === "month" ? "month" : "week",
    timelineGroupBy: source.timelineGroupBy === "assignee" ? "assignee" : "state",
    filtersByProject,
  }
}

export const PLANE_TASKS_STORE_VERSION = 1

/** Only the choices: what Plane returned is fetched again, never kept here, and the search text is not carried over. */
export function partializePlaneTasks(state: PersistedPlaneTasks): PersistedPlaneTasks {
  return {
    view: state.view,
    timelineZoom: state.timelineZoom,
    timelineGroupBy: state.timelineGroupBy,
    filtersByProject: Object.fromEntries(Object.entries(state.filtersByProject).map(([projectId, filters]) => [projectId, { ...filters, query: "" }])),
  }
}

export const usePlaneTasksStore = create<PlaneTasksState>()(
  persist(
    (set) => ({
      view: DEFAULT_PLANE_TASKS_VIEW,
      timelineZoom: "week",
      timelineGroupBy: "state",
      filtersByProject: {},
      setView: (view) => set({ view }),
      setTimelineZoom: (timelineZoom) => set({ timelineZoom }),
      setTimelineGroupBy: (timelineGroupBy) => set({ timelineGroupBy }),
      setFilters: (projectId, patch) => set((state) => ({
        filtersByProject: {
          ...state.filtersByProject,
          [projectId]: { ...(state.filtersByProject[projectId] ?? EMPTY_PLANE_FILTERS), ...patch },
        },
      })),
      resetFilters: (projectId) => set((state) => {
        const { [projectId]: _dropped, ...rest } = state.filtersByProject
        return { filtersByProject: rest }
      }),
    }),
    {
      name: "plane-tasks",
      version: PLANE_TASKS_STORE_VERSION,
      partialize: (state) => partializePlaneTasks(state),
      merge: (persisted, current) => ({ ...current, ...sanitizePersistedPlaneTasks(persisted) }),
    },
  ),
)

/** A project's filters, or the one shared empty value, so a selector's result stays stable. */
export function selectProjectFilters(state: Pick<PlaneTasksState, "filtersByProject">, projectId: string): PlaneFilters {
  return state.filtersByProject[projectId] ?? EMPTY_PLANE_FILTERS
}
