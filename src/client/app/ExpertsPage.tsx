import { useEffect, useState, type FormEvent } from "react"
import { useNavigate, useOutletContext, useParams } from "react-router-dom"
import { Check, GitBranch, Loader2, MessageSquare, Trash2, UserRoundCog, X } from "lucide-react"
import type { ExpertStatus, ExpertSummary, ExpertsSnapshot } from "../../shared/types"
import { Button } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { cn } from "../lib/utils"
import { PageHeader } from "./PageHeader"
import type { KannaState } from "./useKannaState"

/**
 * `/experts/:projectId`: one project's experts, the proposals waiting for the
 * user, and the way into the Head of Product. Everything shown comes from the
 * `experts` snapshot; the buttons are commands.
 */

const STATUS_LABEL: Record<ExpertStatus, string> = {
  idle: "Idle",
  working: "Working",
  review: "Ready for review",
  done: "Approved",
}

const STATUS_CLASS: Record<ExpertStatus, string> = {
  idle: "text-muted-foreground",
  working: "text-yellow-600 dark:text-yellow-400",
  review: "text-blue-600 dark:text-blue-400",
  done: "text-green-600 dark:text-green-400",
}

export function ExpertsPage() {
  const state = useOutletContext<KannaState>()
  const { socket } = state
  const { projectId = "" } = useParams()
  const navigate = useNavigate()
  const [snapshot, setSnapshot] = useState<ExpertsSnapshot | null>(null)
  const [name, setName] = useState("")
  const [focus, setFocus] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)

  useEffect(() => {
    setSnapshot(null)
    return socket.subscribe<ExpertsSnapshot>({ type: "experts", projectId }, setSnapshot)
  }, [socket, projectId])

  async function run<T>(key: string, work: () => Promise<T>) {
    setBusy(key)
    setError(null)
    try {
      return await work()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
      return undefined
    } finally {
      setBusy(null)
    }
  }

  async function openHead() {
    const result = await run("head", () => socket.command<{ chatId: string }>({ type: "expert.openHead", projectId }))
    if (result) navigate(`/chat/${result.chatId}`)
  }

  async function createExpert(event: FormEvent) {
    event.preventDefault()
    const created = await run("create", () => socket.command({ type: "expert.create", projectId, name, focus }))
    if (created !== undefined) {
      setName("")
      setFocus("")
    }
  }

  /**
   * One after another, each making a worktree. A proposal that cannot be
   * accepted (its name is taken, say) is skipped and reported at the end, so
   * one bad one does not leave the rest waiting.
   */
  async function acceptAll(proposalIds: string[]) {
    await run("accept-all", async () => {
      const failures: string[] = []
      for (const proposalId of proposalIds) {
        try {
          await socket.command({ type: "expert.acceptProposal", projectId, proposalId })
        } catch (caught) {
          failures.push(caught instanceof Error ? caught.message : String(caught))
        }
      }
      if (failures.length > 0) throw new Error(`${failures.length} could not be accepted: ${failures.join(" · ")}`)
    })
  }

  async function dismissAll(proposalIds: string[]) {
    await run("dismiss-all", async () => {
      for (const proposalId of proposalIds) await socket.command({ type: "expert.dismissProposal", projectId, proposalId })
    })
  }

  async function removeExpert(expert: ExpertSummary) {
    if (confirmRemove !== expert.id) {
      setConfirmRemove(expert.id)
      return
    }
    setConfirmRemove(null)
    await run(expert.id, () => socket.command({ type: "expert.remove", projectId, expertId: expert.id }))
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto pt-14 md:pt-0">
      <PageHeader title="Experts" subtitle="One expert per feature, each in its own git worktree. The Head of Product assigns the work and reviews it." icon={UserRoundCog} />
      <div className="mx-auto w-full max-w-2xl space-y-8 px-6 pb-16">
        {error ? <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">{error}</p> : null}

        <section className="flex items-center justify-between gap-4 rounded-xl border border-border p-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Head of Product</h2>
            <p className="text-sm text-muted-foreground">Orchestrates the experts: assigns tasks, reviews the result, sends it back when it is not right. It is the project's UniiChat, one chat that never ends: its memory covers everything, however long the project goes on.</p>
          </div>
          <Button size="sm" variant="outline" disabled={busy === "head"} onClick={() => void openHead()}>
            {busy === "head" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
            <span className="ml-1.5">{snapshot?.headChatId ? "Open chat" : "Start"}</span>
          </Button>
        </section>

        {snapshot?.hcom ? (
          <section className="rounded-xl border border-border p-4 text-sm">
            <h2 className="font-semibold">hcom</h2>
            {snapshot.hcom.available ? (
              <p className="text-muted-foreground">
                Connected{snapshot.hcom.version ? ` (${snapshot.hcom.version})` : ""}. Experts and the Head of Product message each other over it; each is addressed by the name shown on its card.
              </p>
            ) : (
              <>
                <p className="text-muted-foreground">Not installed. Experts still work, and reach each other through chat tools only. To let them message over hcom, install it and reopen this page:</p>
                <code className="mt-2 block overflow-x-auto rounded-lg bg-muted px-3 py-2 text-xs">{snapshot.hcom.installCommand}</code>
              </>
            )}
          </section>
        ) : null}

        {snapshot && snapshot.proposals.length > 0 ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold">Proposed ({snapshot.proposals.length})</h2>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" disabled={busy === "accept-all"} onClick={() => void acceptAll(snapshot.proposals.map((proposal) => proposal.id))}>
                  {busy === "accept-all" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span className="ml-1.5">Accept all</span>
                </Button>
                <Button size="sm" variant="ghost" disabled={busy === "dismiss-all"} onClick={() => void dismissAll(snapshot.proposals.map((proposal) => proposal.id))}>
                  {busy === "dismiss-all" ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                  <span className="ml-1.5">Dismiss all</span>
                </Button>
              </div>
            </div>
            {snapshot.proposals.map((proposal) => (
              <div key={proposal.id} className="space-y-2 rounded-xl border border-dashed border-border p-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {proposal.name} <span className="font-normal text-muted-foreground">· {proposal.focus}</span>
                    <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{proposal.id.slice(0, 8)}</span>
                  </div>
                  {proposal.rationale ? <p className="text-sm text-muted-foreground">{proposal.rationale}</p> : null}
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy === proposal.id}
                    onClick={() => void run(proposal.id, () => socket.command({ type: "expert.acceptProposal", projectId, proposalId: proposal.id }))}>
                    {busy === proposal.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    <span className="ml-1.5">Accept</span>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === proposal.id}
                    onClick={() => void run(proposal.id, () => socket.command({ type: "expert.dismissProposal", projectId, proposalId: proposal.id }))}>
                    <X className="h-4 w-4" />
                    <span className="ml-1.5">Dismiss</span>
                  </Button>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Experts</h2>
          {!snapshot ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : snapshot.experts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No experts yet. Add one below, or ask the Head of Product to propose some.</p>
          ) : (
            snapshot.experts.map((expert) => (
              <div key={expert.id} className="space-y-2 rounded-xl border border-border p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{expert.name} <span className="font-normal text-muted-foreground">· {expert.focus}</span></div>
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <GitBranch className="h-3 w-3" />
                      <span className="truncate">{expert.branch}</span>
                      <span>from {expert.baseBranch}</span>
                    </div>
                    {snapshot?.hcom?.available && expert.hcomName ? <div className="mt-0.5 text-xs text-muted-foreground">hcom @{expert.hcomName}</div> : null}
                  </div>
                  <span className={cn("shrink-0 text-xs font-medium", STATUS_CLASS[expert.status])}>{STATUS_LABEL[expert.status]}</span>
                </div>
                {expert.currentTask ? <p className="text-sm text-muted-foreground">{expert.currentTask}</p> : null}
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => navigate(`/chat/${expert.chatId}`)}>
                    <MessageSquare className="h-4 w-4" />
                    <span className="ml-1.5">Open chat</span>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === expert.id} onClick={() => void removeExpert(expert)}
                    onBlur={() => setConfirmRemove((current) => (current === expert.id ? null : current))}>
                    <Trash2 className="h-4 w-4" />
                    <span className="ml-1.5">{confirmRemove === expert.id ? "Remove worktree and branch?" : "Remove"}</span>
                  </Button>
                </div>
              </div>
            ))
          )}
        </section>

        <form onSubmit={(event) => void createExpert(event)} className="space-y-2 rounded-xl border border-border p-4">
          <h2 className="text-sm font-semibold">Add an expert</h2>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, e.g. Billing" aria-label="Expert name" />
          <Input value={focus} onChange={(event) => setFocus(event.target.value)} placeholder="The one feature it owns, e.g. Invoices" aria-label="Expert focus" />
          <Button type="submit" size="sm" disabled={!name.trim() || !focus.trim() || busy === "create"}>
            {busy === "create" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            <span>Create worktree and expert</span>
          </Button>
        </form>
      </div>
    </div>
  )
}
