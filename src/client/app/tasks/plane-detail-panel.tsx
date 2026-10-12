import { CornerLeftUp, ExternalLink, Link2, X } from "lucide-react"
import { useEffect, type ReactNode } from "react"
import type { PlaneWorkItem, PlaneWorkItemDetail } from "../../../shared/plane"
import { Button, buttonVariants } from "../../components/ui/button"
import { formatShortDate } from "../../lib/plane/board"
import { cn } from "../../lib/utils"
import { safeUrl } from "../../lib/plane/html"
import { AssigneeChips, LabelChips, PriorityIcon, priorityLabel, StateBadge } from "./plane-badges"
import { PlaneHtml } from "./plane-html"
import { PlaneErrorState, SkeletonRows } from "./plane-states"

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2 text-foreground">{children}</dd>
    </div>
  )
}

function ItemLink({ item, onOpen }: { item: PlaneWorkItem; onOpen: (item: PlaneWorkItem) => void }) {
  return (
    <button type="button" onClick={() => onOpen(item)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-muted">
      <PriorityIcon priority={item.priority} />
      <span className="shrink-0 tabular-nums text-muted-foreground">{item.identifier}</span>
      <span className="truncate">{item.name}</span>
    </button>
  )
}

function formatStamp(iso: string): string {
  return formatShortDate(iso.slice(0, 10))
}

/**
 * One task in full. The description and every comment are Plane's HTML,
 * written by other people: `PlaneHtml` sanitizes it into React elements.
 * `boardItems` is what the board already loaded, which is where the parent
 * and sub-items come from.
 */
export function PlaneDetailContent({ detail, boardItems, onOpen }: {
  detail: PlaneWorkItemDetail
  boardItems: readonly PlaneWorkItem[]
  onOpen: (item: PlaneWorkItem) => void
}) {
  const parent = detail.parentId ? boardItems.find((item) => item.id === detail.parentId) ?? null : null
  const children = boardItems.filter((item) => item.parentId === detail.id)
  const links = detail.links.map((link) => ({ link, href: safeUrl(link.url) })).filter((entry) => entry.href !== null)
  return (
    <div className="flex flex-col gap-4 p-4">
      <h2 className="break-words text-base font-medium text-foreground">{detail.name}</h2>

      <dl className="flex flex-col gap-2">
        <Field label="State"><StateBadge name={detail.state.name} color={detail.state.color} /></Field>
        <Field label="Priority"><PriorityIcon priority={detail.priority} />{priorityLabel(detail.priority)}</Field>
        <Field label="Assignees">
          {detail.assignees.length > 0
            ? <><AssigneeChips people={detail.assignees} max={4} /><span className="truncate">{detail.assignees.map((person) => person.displayName).join(", ")}</span></>
            : <span className="text-muted-foreground">None</span>}
        </Field>
        <Field label="Labels">
          {detail.labels.length > 0 ? <LabelChips labels={detail.labels} max={6} className="flex-wrap" /> : <span className="text-muted-foreground">None</span>}
        </Field>
        <Field label="Start">{formatShortDate(detail.startDate) || <span className="text-muted-foreground">—</span>}</Field>
        <Field label="Target">{formatShortDate(detail.targetDate) || <span className="text-muted-foreground">—</span>}</Field>
        <Field label="Updated">{formatStamp(detail.updatedAt)}</Field>
      </dl>

      {parent ? (
        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><CornerLeftUp className="size-3" />Parent</h3>
          <ItemLink item={parent} onOpen={onOpen} />
        </section>
      ) : null}

      <section>
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">Description</h3>
        {detail.descriptionHtml.trim() ? <PlaneHtml html={detail.descriptionHtml} /> : <p className="text-xs text-muted-foreground">No description</p>}
      </section>

      {children.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">Sub-items ({children.length})</h3>
          {children.map((item) => <ItemLink key={item.id} item={item} onOpen={onOpen} />)}
        </section>
      ) : null}

      {links.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">Links</h3>
          <ul className="flex flex-col gap-1">
            {links.map(({ link, href }) => (
              <li key={link.id}>
                <a href={href ?? undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-xs text-primary hover:underline">
                  <Link2 className="size-3 shrink-0" />
                  <span className="truncate">{link.title || href}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">Comments ({detail.comments.length})</h3>
        {detail.comments.length === 0 ? <p className="text-xs text-muted-foreground">No comments</p> : null}
        <div className="flex flex-col gap-3">
          {detail.comments.map((comment) => (
            <article key={comment.id} className="rounded-lg border border-border p-2.5">
              <header className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate font-medium text-foreground">{comment.author}</span>
                <span className="shrink-0">{formatStamp(comment.createdAt)}</span>
              </header>
              <PlaneHtml html={comment.html} />
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}

/** Right-hand panel from `md` up, a full-screen sheet on a phone. */
export function PlaneDetailPanel({ item, detail, loading, error, boardItems, onOpen, onClose, onRetry, onOpenSettings }: {
  /** The board's copy of the task, for its header while the full detail loads. */
  item: PlaneWorkItem | null
  detail: PlaneWorkItemDetail | null
  loading: boolean
  error: string | null
  boardItems: readonly PlaneWorkItem[]
  onOpen: (item: PlaneWorkItem) => void
  onClose: () => void
  onRetry: () => void
  onOpenSettings: () => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  const shown = detail ?? item
  const href = safeUrl(shown?.url)
  return (
    <aside
      aria-label="Task detail"
      className="fixed inset-0 z-40 flex flex-col bg-background md:static md:inset-auto md:z-auto md:w-[26rem] md:shrink-0 md:border-l md:border-border"
    >
      <header className="flex items-center gap-2 border-b border-border px-4 py-2">
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{shown?.identifier ?? "Task"}</span>
        <div className="ml-auto flex items-center gap-1">
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 gap-1.5 px-2 text-xs")}>
              <ExternalLink className="size-3.5" />Open in Plane
            </a>
          ) : null}
          <Button type="button" variant="ghost" size="icon" aria-label="Close detail" onClick={onClose}><X className="size-4" /></Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {detail ? (
          <PlaneDetailContent detail={detail} boardItems={boardItems} onOpen={onOpen} />
        ) : error ? (
          <PlaneErrorState message={error} onRetry={onRetry} onOpenSettings={onOpenSettings} />
        ) : (
          <>
            {item ? <h2 className="break-words p-4 pb-0 text-base font-medium">{item.name}</h2> : null}
            {loading ? <SkeletonRows count={4} /> : null}
          </>
        )}
      </div>
    </aside>
  )
}
