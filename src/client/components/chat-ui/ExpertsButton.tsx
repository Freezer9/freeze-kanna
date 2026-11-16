import { useEffect, useState } from "react"
import { UserRoundCog } from "lucide-react"
import type { ExpertsSnapshot } from "../../../shared/types"
import type { KannaSocket } from "../../app/socket"
import { Button } from "../ui/button"

/**
 * The way into a project's Experts page from its chats' top bar. A badge counts
 * the proposals waiting for the user, since they wait there and nothing else
 * says so.
 */
export function ExpertsButton({ socket, projectId, onOpen }: { socket: KannaSocket; projectId: string; onOpen: () => void }) {
  const [pending, setPending] = useState(0)

  useEffect(() => {
    setPending(0)
    return socket.subscribe<ExpertsSnapshot>({ type: "experts", projectId }, (snapshot) => setPending(snapshot.proposals.length))
  }, [socket, projectId])

  return (
    <Button
      variant="ghost"
      size="none"
      onClick={onOpen}
      title={pending > 0 ? `Experts: ${pending} proposed, waiting for you` : "Experts"}
      aria-label={pending > 0 ? `Experts, ${pending} proposed` : "Experts"}
      className="relative border border-border/0 hover:!border-border/0 px-1.5 h-9 hover:!bg-transparent max-md:h-[45px] max-md:w-[42px] max-md:px-0"
    >
      <UserRoundCog strokeWidth={2} className="h-4 max-md:h-5 max-md:w-5" />
      {pending > 0 ? (
        <span className="absolute -right-0.5 top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-medium leading-4 text-primary-foreground">{pending}</span>
      ) : null}
    </Button>
  )
}
