import { useMemo, useState } from "react"
import type { PlaneWorkItem } from "../../../shared/plane"
import { Button } from "../../components/ui/button"
import { formatShortDate, isOverdue, sortItems } from "../../lib/plane/board"
import { cn } from "../../lib/utils"
import { AssigneeChips, LabelChips, PriorityIcon, StateBadge } from "./plane-badges"

/** More rows than this are drawn in chunks: a 2,000-item project would otherwise mount 2,000 rows at once. */
export const LIST_CHUNK = 500

export function PlaneListRow({ item, today, selected, onOpen }: {
  item: PlaneWorkItem
  today: string
  selected: boolean
  onOpen: (item: PlaneWorkItem) => void
}) {
  const overdue = isOverdue(item, today)
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-left text-sm hover:bg-muted md:grid-cols-[auto_5rem_minmax(0,1fr)_9rem_6rem_auto_5rem]",
        selected && "bg-muted",
      )}
    >
      <PriorityIcon priority={item.priority} />
      <span className="text-xs tabular-nums text-muted-foreground">{item.identifier}</span>
      <span className="truncate text-foreground">{item.name}</span>
      <StateBadge name={item.state.name} color={item.state.color} className="hidden md:inline-flex" />
      <LabelChips labels={item.labels} max={1} className="hidden md:flex" />
      <AssigneeChips people={item.assignees} max={3} className="hidden md:flex" />
      <span className={cn("text-right text-xs tabular-nums text-muted-foreground", overdue && "font-medium text-red-600 dark:text-red-400")}>
        {formatShortDate(item.targetDate)}
      </span>
    </button>
  )
}

export function PlaneListView({ items, today, selectedId, onOpen }: {
  items: readonly PlaneWorkItem[]
  today: string
  selectedId: string | null
  onOpen: (item: PlaneWorkItem) => void
}) {
  const sorted = useMemo(() => sortItems(items), [items])
  const [limit, setLimit] = useState(LIST_CHUNK)
  const shown = sorted.slice(0, limit)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {shown.map((item) => (
        <PlaneListRow key={item.id} item={item} today={today} selected={item.id === selectedId} onOpen={onOpen} />
      ))}
      {sorted.length > shown.length ? (
        <div className="flex items-center justify-center gap-3 p-4 text-xs text-muted-foreground">
          Showing {shown.length} of {sorted.length}
          <Button type="button" variant="outline" size="sm" onClick={() => setLimit((current) => current + LIST_CHUNK)}>Show more</Button>
        </div>
      ) : null}
    </div>
  )
}
