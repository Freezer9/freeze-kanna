import { Minus, SignalHigh, SignalLow, SignalMedium, TriangleAlert, type LucideIcon } from "lucide-react"
import type { PlaneLabel, PlanePerson, PlanePriority } from "../../../shared/plane"
import { initials } from "../../lib/plane/board"
import { cn } from "../../lib/utils"

const PRIORITY_META: Record<PlanePriority, { label: string; Icon: LucideIcon; className: string }> = {
  urgent: { label: "Urgent", Icon: TriangleAlert, className: "text-red-600 dark:text-red-400" },
  high: { label: "High", Icon: SignalHigh, className: "text-orange-600 dark:text-orange-400" },
  medium: { label: "Medium", Icon: SignalMedium, className: "text-yellow-600 dark:text-yellow-400" },
  low: { label: "Low", Icon: SignalLow, className: "text-blue-600 dark:text-blue-400" },
  none: { label: "No priority", Icon: Minus, className: "text-muted-foreground" },
}

export function priorityLabel(priority: PlanePriority): string {
  return PRIORITY_META[priority]?.label ?? "No priority"
}

export function PriorityIcon({ priority, className }: { priority: PlanePriority; className?: string }) {
  const meta = PRIORITY_META[priority] ?? PRIORITY_META.none
  return <meta.Icon role="img" aria-label={meta.label} className={cn("size-3.5 shrink-0", meta.className, className)} />
}

/** Plane gives each state and label its own colour, so the dot's colour is data, not a theme token. */
export function ColorDot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} />
}

export function StateBadge({ name, color, className }: { name: string; color: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs", className)}>
      <ColorDot color={color} />
      <span className="truncate">{name}</span>
    </span>
  )
}

export function AssigneeChips({ people, max = 3, className }: { people: readonly PlanePerson[]; max?: number; className?: string }) {
  if (people.length === 0) return null
  const shown = people.slice(0, max)
  const hidden = people.length - shown.length
  return (
    <span className={cn("flex shrink-0 items-center -space-x-1.5", className)} title={people.map((person) => person.displayName).join(", ")}>
      {shown.map((person) => (
        <span
          key={person.id}
          className="flex size-5 items-center justify-center rounded-full border border-background bg-muted text-[9px] font-medium text-muted-foreground"
        >
          {initials(person.displayName)}
        </span>
      ))}
      {hidden > 0 ? (
        <span className="flex size-5 items-center justify-center rounded-full border border-background bg-muted text-[9px] font-medium text-muted-foreground">+{hidden}</span>
      ) : null}
    </span>
  )
}

export function LabelChips({ labels, max = 2, className }: { labels: readonly PlaneLabel[]; max?: number; className?: string }) {
  if (labels.length === 0) return null
  const shown = labels.slice(0, max)
  const hidden = labels.length - shown.length
  return (
    <span className={cn("flex min-w-0 items-center gap-1", className)} title={labels.map((label) => label.name).join(", ")}>
      {shown.map((label) => (
        <span key={label.id} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-[10px] text-muted-foreground">
          <ColorDot color={label.color} className="size-1.5" />
          <span className="truncate">{label.name}</span>
        </span>
      ))}
      {hidden > 0 ? <span className="shrink-0 text-[10px] text-muted-foreground">+{hidden}</span> : null}
    </span>
  )
}
