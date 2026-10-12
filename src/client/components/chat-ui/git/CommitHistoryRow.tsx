import { ArrowUp, GitCommitHorizontal } from "lucide-react"
import { getRepoUrlLabel } from "../../../../shared/git-url"
import type { ChatBranchHistoryEntry } from "../../../../shared/types"
import { formatRelativeTime } from "../../../lib/formatters"
import { WidgetRow } from "../widgets/parts"
import { ChecksIcon } from "./PullRequestState"
import { CARD_PILL_CLASS } from "./shared"

function openInNewTab(url: string) {
  if (typeof window === "undefined") return
  window.open(url, "_blank", "noopener,noreferrer")
}

/**
 * A commit in the History card, laid out like a PR row in the branch picker:
 * its message, the author (and any tags) under it, its age on the right and
 * its checks under that. A commit not on the remote yet shows ↑ as its main
 * icon. Opens on its forge (GitHub or GitLab) when the repo is on one.
 */
export function CommitHistoryRow({ entry, isPendingPush = false, className }: {
  entry: ChatBranchHistoryEntry
  isPendingPush?: boolean
  className?: string
}) {
  const relativeTime = formatRelativeTime(entry.authoredAt)
  return (
    <WidgetRow
      icon={isPendingPush
        ? <span title="Not pushed yet" aria-label="Not pushed yet" className="flex"><ArrowUp className="text-foreground" /></span>
        : <GitCommitHorizontal />}
      title={entry.summary}
      subtitle={entry.authorName || entry.tags.length > 0 ? (
        <span className="flex min-w-0 items-center gap-1">
          {entry.authorName ? <span className="truncate">{entry.authorName}</span> : null}
          {entry.tags.map((tag) => (
            <span key={tag} className={CARD_PILL_CLASS}>{tag}</span>
          ))}
        </span>
      ) : undefined}
      meta={relativeTime || undefined}
      subMeta={entry.checks ? <ChecksIcon checks={entry.checks} /> : undefined}
      // No native tooltip: the list's CommitHoverCard shows the whole commit.
      rowKey={entry.sha}
      className={className}
      onActivate={entry.commitUrl ? () => openInNewTab(entry.commitUrl!) : undefined}
      aria-label={entry.commitUrl ? `Open commit ${entry.sha.slice(0, 7)} on ${getRepoUrlLabel(entry.commitUrl)}` : undefined}
    />
  )
}
