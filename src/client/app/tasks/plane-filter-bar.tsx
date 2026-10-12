import { Check, ChevronDown, Search, X } from "lucide-react"
import type { ReactNode } from "react"
import { PLANE_STATE_GROUP_ORDER, type PlaneLabel, type PlanePerson, type PlanePriority, type PlaneStateGroup } from "../../../shared/plane"
import { Button } from "../../components/ui/button"
import { Input } from "../../components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover"
import { hasActiveFilters, PRIORITY_ORDER, UNASSIGNED_FILTER_ID, type PlaneFilters } from "../../lib/plane/board"
import { cn } from "../../lib/utils"
import { ColorDot, PriorityIcon, priorityLabel } from "./plane-badges"

const STATE_GROUP_LABEL: Record<PlaneStateGroup, string> = {
  backlog: "Backlog",
  unstarted: "Unstarted",
  started: "Started",
  completed: "Completed",
  cancelled: "Cancelled",
}

interface FilterOption {
  value: string
  label: string
  icon?: ReactNode
}

function FilterMenu({ label, options, selected, onChange }: {
  label: string
  options: readonly FilterOption[]
  selected: readonly string[]
  onChange: (next: string[]) => void
}) {
  const active = selected.length > 0
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={cn("h-8 gap-1.5 px-2.5 text-xs", active && "border-primary/50")} aria-label={`Filter by ${label.toLowerCase()}`}>
          {label}
          {active ? <span className="rounded bg-primary/10 px-1 text-[10px] font-medium">{selected.length}</span> : null}
          <ChevronDown className="size-3 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-1">
        {options.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing to filter by</p>
        ) : (
          <div className="max-h-64 overflow-y-auto">
            {options.map((option) => {
              const isSelected = selected.includes(option.value)
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onChange(isSelected ? selected.filter((value) => value !== option.value) : [...selected, option.value])}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                >
                  <Check className={cn("size-3 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                </button>
              )
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function PlaneFilterBar({ filters, people, labels, onChange, onReset }: {
  filters: PlaneFilters
  people: readonly PlanePerson[]
  labels: readonly PlaneLabel[]
  onChange: (patch: Partial<PlaneFilters>) => void
  onReset: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filters.query}
          onChange={(event) => onChange({ query: event.target.value })}
          placeholder="Search tasks"
          aria-label="Search tasks"
          type="search"
          autoComplete="off"
          className="h-8 w-44 pl-8 text-sm"
        />
      </div>
      <FilterMenu
        label="State"
        options={PLANE_STATE_GROUP_ORDER.map((group) => ({ value: group, label: STATE_GROUP_LABEL[group] }))}
        selected={filters.stateGroups}
        onChange={(next) => onChange({ stateGroups: next as PlaneStateGroup[] })}
      />
      <FilterMenu
        label="Priority"
        options={PRIORITY_ORDER.map((priority) => ({ value: priority, label: priorityLabel(priority), icon: <PriorityIcon priority={priority} /> }))}
        selected={filters.priorities}
        onChange={(next) => onChange({ priorities: next as PlanePriority[] })}
      />
      <FilterMenu
        label="Assignee"
        options={[{ value: UNASSIGNED_FILTER_ID, label: "No assignee" }, ...people.map((person) => ({ value: person.id, label: person.displayName }))]}
        selected={filters.assigneeIds}
        onChange={(next) => onChange({ assigneeIds: next })}
      />
      <FilterMenu
        label="Label"
        options={labels.map((label) => ({ value: label.id, label: label.name, icon: <ColorDot color={label.color} /> }))}
        selected={filters.labelIds}
        onChange={(next) => onChange({ labelIds: next })}
      />
      {hasActiveFilters(filters) ? (
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs text-muted-foreground" onClick={onReset}>
          <X className="size-3" />
          Clear
        </Button>
      ) : null}
    </div>
  )
}
