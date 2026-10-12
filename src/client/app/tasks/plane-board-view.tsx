import { useMemo, useState } from "react"
import type { PlaneWorkItem } from "../../../shared/plane"
import { Button } from "../../components/ui/button"
import { buildBoardColumns, formatShortDate, isOverdue, type PlaneBoardColumn } from "../../lib/plane/board"
import { cn } from "../../lib/utils"
import { AssigneeChips, LabelChips, PriorityIcon, StateBadge } from "./plane-badges"

const COLUMN_CHUNK = 100

/** Read-only: a card opens the task's detail, nothing on the board can be dragged or edited. */
export function PlaneBoardCard({ item, today, selected, onOpen }: {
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
        "flex w-full flex-col gap-2 rounded-lg border border-border bg-card p-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "border-primary/60",
      )}
    >
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <PriorityIcon priority={item.priority} />
        <span className="tabular-nums">{item.identifier}</span>
      </span>
      <span className="line-clamp-3 break-words text-foreground">{item.name}</span>
      <span className="flex items-center justify-between gap-2">
        <LabelChips labels={item.labels} max={2} />
        <span className="flex shrink-0 items-center gap-2">
          {item.targetDate ? (
            <span className={cn("text-xs tabular-nums text-muted-foreground", overdue && "font-medium text-red-600 dark:text-red-400")}>
              {formatShortDate(item.targetDate)}
            </span>
          ) : null}
          <AssigneeChips people={item.assignees} max={2} />
        </span>
      </span>
    </button>
  )
}

function BoardColumn({ column, today, selectedId, onOpen }: {
  column: PlaneBoardColumn
  today: string
  selectedId: string | null
  onOpen: (item: PlaneWorkItem) => void
}) {
  const [limit, setLimit] = useState(COLUMN_CHUNK)
  const shown = column.items.slice(0, limit)
  return (
    <section aria-label={column.state.name} className="flex h-full w-72 shrink-0 flex-col rounded-xl bg-muted/40">
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <StateBadge name={column.state.name} color={column.state.color} className="font-medium" />
        <span className="text-xs tabular-nums text-muted-foreground">{column.items.length}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {shown.length === 0 ? <p className="px-1 py-2 text-xs text-muted-foreground">No tasks</p> : null}
        {shown.map((item) => (
          <PlaneBoardCard key={item.id} item={item} today={today} selected={item.id === selectedId} onOpen={onOpen} />
        ))}
        {column.items.length > shown.length ? (
          <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={() => setLimit((current) => current + COLUMN_CHUNK)}>
            Show more ({column.items.length - shown.length})
          </Button>
        ) : null}
      </div>
    </section>
  )
}

export function PlaneBoardView({ states, items, today, selectedId, onOpen }: {
  states: Parameters<typeof buildBoardColumns>[0]
  items: readonly PlaneWorkItem[]
  today: string
  selectedId: string | null
  onOpen: (item: PlaneWorkItem) => void
}) {
  const columns = useMemo(() => buildBoardColumns(states, items), [states, items])
  return (
    <div className="min-h-0 flex-1 overflow-x-auto">
      <div className="flex h-full gap-3 p-4">
        {columns.map((column) => (
          <BoardColumn key={column.state.id} column={column} today={today} selectedId={selectedId} onOpen={onOpen} />
        ))}
      </div>
    </div>
  )
}
