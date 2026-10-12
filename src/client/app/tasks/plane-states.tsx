import { TriangleAlert, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "../../components/ui/button"
import { Skeleton } from "../../components/ui/skeleton"
import { cn } from "../../lib/utils"

/** Every Tasks page: the room the terminal page leaves for the phone's floating back button. */
export function TasksShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col pt-14 md:pt-0", className)}>{children}</div>
}

/** What a failed or unconfigured Plane shows in place of the page's content. */
export function PlaneErrorState({
  message,
  onRetry,
  onOpenSettings,
}: {
  message: string
  onRetry?: () => void
  onOpenSettings: () => void
}) {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <TriangleAlert className="size-6 text-muted-foreground" />
      <p className="text-sm text-foreground">{message}</p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>Settings → Plane</Button>
        {onRetry ? <Button type="button" variant="secondary" size="sm" onClick={onRetry}>Try again</Button> : null}
      </div>
    </div>
  )
}

export function PlaneEmptyState({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint?: string }) {
  return (
    <div className="mx-auto flex max-w-sm flex-1 flex-col items-center justify-center gap-1.5 p-8 text-center">
      <Icon className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function SkeletonRows({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2 p-4", className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
    </div>
  )
}
