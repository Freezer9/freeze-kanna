import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { EXPERTS_ROOT } from "../shared/branding"
import { expertHcomName, HEAD_HCOM_NAME, HCOM_NAME_PATTERN } from "../shared/expert-hcom"
import type { ExpertProposal, ExpertStatus, ExpertSummary, ExpertsSnapshot, HcomStatus } from "../shared/types"
import { runGit } from "./diff-store"
import { isInsideRoot, slugifyCoworkTitle } from "./coworks"
import { resolveLocalPath } from "./paths"

/**
 * Experts: a chat focused on one feature of a project, working in a git
 * worktree of its own, plus a Head of Product chat that hands out the work and
 * reviews it.
 *
 * An expert's worktree is a project of kind "expert" (as a cowork's folder is
 * a project of kind "cowork"), so its chat, terminal and diff all work
 * unchanged. They are kept in their own file rather than the event log: they
 * are a small, rarely written list, and the log's replay and compaction have
 * no part in them.
 */

export const HEAD_OF_PRODUCT_TITLE = "Head of Product"

export function getExpertsRoot() {
  return resolveLocalPath(EXPERTS_ROOT)
}

/** By name alone, no disk access. Provider session history knows worktrees as plain paths. */
export function isPathInExpertsRoot(target: string, root = getExpertsRoot()) {
  const relative = path.relative(root, path.resolve(target))
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

interface ExpertsFile {
  experts: ExpertSummary[]
  proposals: Array<ExpertProposal & { projectId: string }>
  /** projectId → Head of Product chat id. */
  heads: Record<string, string>
}

export interface ExpertsDeps {
  filePath: string
  root?: string
  store: {
    getProject(projectId: string): { id: string; localPath: string; kind?: string; deletedAt?: number } | null | undefined
    getChat(chatId: string): { id: string; projectId: string; deletedAt?: number; hasMessages?: boolean; lastMessageAt?: number } | null | undefined
    openProject(localPath: string, title?: string, kind?: "cowork" | "expert"): Promise<{ id: string }>
    removeProject(projectId: string): Promise<void>
    renameChat(chatId: string, title: string): Promise<void>
  }
  chatCommands: {
    create(projectId: string): Promise<{ result: { chatId: string } }>
  }
  /** Absent where hcom is not wired in; experts then talk through chat tools only. */
  hcom?: {
    status(): HcomStatus
    send(projectId: string, message: { from: string; to: string; text: string; intent?: string; thread?: string }): Promise<void>
  }
  /**
   * Where the Head of Product's chat comes from. It is the project's UniiChat
   * (see unii.ts), so its memory never fills up however long the project
   * goes on. Without it the Head is an ordinary chat made here.
   */
  uniiChat?: (projectId: string, options: { title: string; adopt?: string }) => Promise<string>
  /** Called with the project whose experts snapshot changed. */
  onChange: (projectId: string) => void
  now?: () => number
}

function normalize(text: string) {
  return text.trim().replace(/\s+/g, " ").toLowerCase()
}

async function git(args: string[], cwd: string) {
  const result = await runGit(args, cwd)
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed`)
  return result.stdout.trim()
}

export class ExpertService {
  private data: ExpertsFile = { experts: [], proposals: [], heads: {} }
  private readonly root: string
  private readonly now: () => number
  /** Writes are chained so two commands never interleave their read-modify-write. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ExpertsDeps) {
    this.root = deps.root ?? getExpertsRoot()
    this.now = deps.now ?? Date.now
  }

  async initialize() {
    try {
      const parsed = JSON.parse(await readFile(this.deps.filePath, "utf8")) as Partial<ExpertsFile>
      this.data = {
        experts: parsed.experts ?? [],
        proposals: parsed.proposals ?? [],
        heads: parsed.heads ?? {},
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }

  private async save() {
    await mkdir(path.dirname(this.deps.filePath), { recursive: true })
    const tmp = `${this.deps.filePath}.tmp`
    await writeFile(tmp, JSON.stringify(this.data, null, 2))
    await rename(tmp, this.deps.filePath)
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  /** The project an expert works for, whichever of its two projects `projectId` is. */
  parentProjectId(projectId: string) {
    return this.data.experts.find((expert) => expert.expertProjectId === projectId)?.projectId ?? projectId
  }

  private summary(expert: ExpertSummary): ExpertSummary {
    return { ...expert, hcomName: expertHcomName(expert.name) }
  }

  list(projectId: string): ExpertSummary[] {
    return this.data.experts.filter((expert) => expert.projectId === projectId).map((expert) => this.summary(expert))
  }

  get(expertId: string) {
    return this.data.experts.find((expert) => expert.id === expertId)
  }

  /** An expert is addressed by id or by name. */
  find(projectId: string, ref: string) {
    const wanted = normalize(ref)
    return this.data.experts.find((expert) => expert.projectId === projectId && (expert.id === ref || normalize(expert.name) === wanted))
  }

  expertOfChat(chatId: string) {
    return this.data.experts.find((expert) => expert.chatId === chatId)
  }

  /** The project a chat's work is for: its own, or the one its expert works for. */
  projectOfChat(chatId: string) {
    const projectId = this.headProjectOf(chatId) ?? this.deps.store.getChat(chatId)?.projectId
    if (!projectId) throw new Error("This chat has no project.")
    return this.parentProjectId(projectId)
  }

  /** Every project that has an expert or a Head of Product. */
  projectIds() {
    return [...new Set([...this.data.experts.map((expert) => expert.projectId), ...Object.keys(this.data.heads)])]
  }

  /**
   * What the sidebar needs to list an expert's chats under the project it
   * works for: its worktree project, mapped to that project and the expert.
   */
  sidebarLinks() {
    return new Map(this.data.experts.map((expert) => [expert.expertProjectId, {
      parentProjectId: expert.projectId,
      expert: {
        name: expert.name,
        focus: expert.focus,
        status: expert.status,
        ...(expert.currentTask ? { task: expert.currentTask } : {}),
      },
    }] as const))
  }

  /** The chats of a project that can be reached over hcom, by their hcom name. */
  hcomTargets(projectId: string): Array<{ name: string; chatId: string }> {
    const head = this.data.heads[projectId]
    return [
      ...(head ? [{ name: HEAD_HCOM_NAME, chatId: head }] : []),
      ...this.data.experts.filter((expert) => expert.projectId === projectId).map((expert) => ({ name: expertHcomName(expert.name), chatId: expert.chatId })),
    ]
  }

  hcomNameOfChat(chatId: string) {
    const expert = this.expertOfChat(chatId)
    if (expert) return expertHcomName(expert.name)
    return this.headProjectOf(chatId) ? HEAD_HCOM_NAME : undefined
  }

  chatOfHcomName(projectId: string, name: string) {
    return this.hcomTargets(projectId).find((target) => target.name === name)?.chatId
  }

  /** Sends over hcom as this chat's expert (or the Head). */
  async sendHcom(chatId: string, message: { to: string; text: string; intent?: string; thread?: string }) {
    const hcom = this.deps.hcom
    if (!hcom?.status().available) throw new Error("hcom is not installed. Use send_message to reach another chat.")
    const from = this.hcomNameOfChat(chatId)
    if (!from) throw new Error("Only an expert or the Head of Product can send over hcom.")
    if (!HCOM_NAME_PATTERN.test(message.to)) throw new Error("hcom names are lowercase letters, digits and underscores. list_experts shows each expert's hcomName.")
    if (message.to === from) throw new Error("A chat cannot message itself.")
    await hcom.send(this.projectOfChat(chatId), { from, ...message })
  }

  /** The Head of Product chat's project, when `chatId` is one. */
  headProjectOf(chatId: string) {
    return Object.entries(this.data.heads).find(([, headChatId]) => headChatId === chatId)?.[0]
  }

  snapshot(projectId: string): ExpertsSnapshot {
    const headChatId = this.data.heads[projectId]
    return {
      projectId,
      ...(headChatId ? { headChatId } : {}),
      ...(this.deps.hcom ? { hcom: this.deps.hcom.status() } : {}),
      experts: this.list(projectId),
      proposals: this.data.proposals.filter((proposal) => proposal.projectId === projectId).map(({ projectId: _, ...proposal }) => proposal),
    }
  }

  /**
   * The role of a chat that has one, told to it with each turn. It rides the
   * turn notices because that is the one place every provider's turn passes
   * through; the text is short for that reason.
   */
  buildTurnNotice(chatId: string): string | null {
    const expert = this.expertOfChat(chatId)
    if (expert) {
      return [
        `You are ${expert.name}, the expert for "${expert.focus}" in this project. You work in your own git worktree (${expert.worktreePath}) on branch ${expert.branch}, which started from ${expert.baseBranch}.`,
        "- Stay within your feature. Commit your work to your branch as you go; never touch the base branch or another expert's worktree.",
        "- Your tasks and feedback come from the Head of Product, who reviews what you commit. End each turn with a report: what you did, what you tested and the result, and anything left open.",
        "- Use `list_experts` to see the others; ask the user, not another expert, about work outside your feature.",
        ...this.hcomNoticeLines(expert.name),
      ].join("\n")
    }
    if (this.headProjectOf(chatId)) {
      return [
        "You are the Head of Product of this project. You orchestrate its experts; you do not build features yourself.",
        "- `list_experts` shows the experts and their status. When work needs an owner that does not exist, make one with `create_expert` (give it a `task` and it starts at once) when the user asked for it or the split is clear. Use `propose_expert` when you want the user's say first. A proposal is accepted by the user, not by you, on the project's Experts page (the Experts button in the top bar, with a count of what waits). When you have proposed, say so and tell the user where to accept; do not wait on experts that do not exist yet, and do not propose the same feature again.",
        "- `dismiss_proposal` withdraws proposals you made that no longer fit, by the id `list_experts` shows. Do it yourself instead of asking the user to.",
        "- `assign_expert_task` hands an expert a task, with the goal, what done means and what to report. Its reply arrives here as a message. An expert's first task runs on Sonnet; pass `model` (opus, say) only for a task that needs more, such as a hard design or a stubborn bug.",
        "- Then `review_expert`: read the diff and the code in its worktree and run the tests there. `approve_expert` when it is right; otherwise `request_changes` with specifics, and review again. Do not approve work you have not checked.",
        "- Approving does not merge. The user merges an expert's branch.",
        ...this.hcomNoticeLines(HEAD_HCOM_NAME),
      ].join("\n")
    }
    return null
  }

  private hcomNoticeLines(self: string) {
    if (!this.deps.hcom?.status().available) return []
    return [
      `- You are \`${expertHcomName(self)}\` on hcom, and so are the others (\`list_experts\` gives each hcomName; the Head of Product is \`${HEAD_HCOM_NAME}\`). \`hcom_send\` messages one of them. Theirs reach you as a message starting "[hcom]". Use it for a short question or a heads-up between experts; a task or a review still goes through the Head.`,
    ]
  }

  // ── Experts ────────────────────────────────────────────────────────────

  create(projectId: string, input: { name: string; focus: string }) {
    return this.serialize(async () => {
      const name = input.name.trim()
      const focus = input.focus.trim()
      if (!name || !focus) throw new Error("An expert needs a name and a focus.")
      const project = this.deps.store.getProject(projectId)
      if (!project || project.deletedAt) throw new Error("Project not found")
      if (project.kind) throw new Error("Experts belong to an ordinary project.")
      if (expertHcomName(name) === HEAD_HCOM_NAME) throw new Error(`"${HEAD_HCOM_NAME}" is the Head of Product's name on hcom. Pick another name.`)
      const clash = this.data.experts.find((expert) =>
        expert.projectId === projectId
        && (normalize(expert.focus) === normalize(focus) || normalize(expert.name) === normalize(name) || expertHcomName(expert.name) === expertHcomName(name)))
      if (clash) throw new Error(`${clash.name} already covers "${clash.focus}". A project has one expert per feature.`)

      const repoRoot = await git(["rev-parse", "--show-toplevel"], project.localPath).catch(() => {
        throw new Error("Experts need a git repository: each works in a worktree of it.")
      })
      const baseBranch = await git(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot)
      if (baseBranch === "HEAD") throw new Error("Check out a branch first: the expert's branch starts from it.")

      const slug = slugifyCoworkTitle(name)
      const branch = `expert/${slug}`
      const worktreePath = path.join(this.root, `${slugifyCoworkTitle(path.basename(repoRoot))}-${projectId.slice(0, 8)}`, slug)
      await mkdir(path.dirname(worktreePath), { recursive: true })
      await git(["worktree", "add", "-b", branch, worktreePath, baseBranch], repoRoot)

      let expertProjectId: string | undefined
      try {
        const expertProject = await this.deps.store.openProject(worktreePath, name, "expert")
        expertProjectId = expertProject.id
        const { result } = await this.deps.chatCommands.create(expertProject.id)
        await this.deps.store.renameChat(result.chatId, name)
        const record: ExpertSummary = {
          id: crypto.randomUUID(),
          projectId,
          expertProjectId: expertProject.id,
          chatId: result.chatId,
          name,
          focus,
          branch,
          baseBranch,
          worktreePath,
          status: "idle",
          updatedAt: this.now(),
        }
        this.data.experts.push(record)
        await this.save()
        this.deps.onChange(projectId)
        return this.summary(record)
      } catch (error) {
        // Nothing of a half-made expert is left behind.
        if (expertProjectId) await this.deps.store.removeProject(expertProjectId).catch(() => {})
        await runGit(["worktree", "remove", "--force", worktreePath], repoRoot).catch(() => {})
        await runGit(["branch", "-D", branch], repoRoot).catch(() => {})
        throw error
      }
    })
  }

  /** The worktree and its branch go too unless `keepFiles`; unmerged work is only lost when the user asks for it. */
  remove(expertId: string, options?: { keepFiles?: boolean }) {
    return this.serialize(async () => {
      const expert = this.get(expertId)
      if (!expert) throw new Error("Expert not found")
      if (!options?.keepFiles) {
        if (!(await isInsideRoot(expert.worktreePath, this.root))) {
          throw new Error("Refusing to remove a worktree outside the Experts root")
        }
        const project = this.deps.store.getProject(expert.projectId)
        const repoRoot = project ? await git(["rev-parse", "--show-toplevel"], project.localPath).catch(() => null) : null
        if (repoRoot) {
          await git(["worktree", "remove", "--force", expert.worktreePath], repoRoot)
          await runGit(["branch", "-D", expert.branch], repoRoot).catch(() => {})
        } else {
          await rm(expert.worktreePath, { recursive: true, force: true })
        }
      }
      await this.deps.store.removeProject(expert.expertProjectId)
      this.data.experts = this.data.experts.filter((entry) => entry.id !== expertId)
      await this.save()
      this.deps.onChange(expert.projectId)
      return expert.projectId
    })
  }

  setStatus(expertId: string, status: ExpertStatus, currentTask?: string | null) {
    return this.serialize(async () => {
      const expert = this.get(expertId)
      if (!expert) throw new Error("Expert not found")
      expert.status = status
      if (currentTask === null) delete expert.currentTask
      else if (currentTask !== undefined) expert.currentTask = currentTask
      expert.updatedAt = this.now()
      await this.save()
      this.deps.onChange(expert.projectId)
      return expert
    })
  }

  /** An expert's turn ended: what it was doing is now waiting for the Head's review. */
  async handleChatSettled(chatId: string) {
    const expert = this.expertOfChat(chatId)
    if (expert?.status === "working") await this.setStatus(expert.id, "review")
  }

  /** What the Head reviews: the branch's commits and diff against its base, and what is not committed yet. */
  async review(expertId: string) {
    const expert = this.get(expertId)
    if (!expert) throw new Error("Expert not found")
    const cwd = expert.worktreePath
    const range = `${expert.baseBranch}..${expert.branch}`
    const [commits, diffStat, uncommitted] = await Promise.all([
      git(["log", "--oneline", "--no-decorate", "-n", "30", range], cwd),
      git(["diff", "--stat", `${expert.baseBranch}...${expert.branch}`], cwd),
      git(["status", "--short"], cwd),
    ])
    return {
      expert: this.list(expert.projectId).find((entry) => entry.id === expertId)!,
      commits: commits.split("\n").filter(Boolean),
      diffStat,
      uncommitted: uncommitted.split("\n").filter(Boolean),
    }
  }

  /**
   * The expert for a feature, made if the project has none, and found if it
   * has: asking twice is not an error, so a Head can say "make sure this one
   * exists" without looking first. An expert whose chat is gone (deleted) gets
   * a new one. Proposals for the same feature are withdrawn, since this is
   * what they were for.
   */
  async ensureExpert(projectId: string, input: { name: string; focus: string }) {
    const name = input.name.trim()
    const focus = input.focus.trim()
    const existing = this.data.experts.find((expert) =>
      expert.projectId === projectId
      && (normalize(expert.focus) === normalize(focus) || normalize(expert.name) === normalize(name) || expertHcomName(expert.name) === expertHcomName(name)))
    const created = !existing
    const expert = existing ? this.summary(existing) : await this.create(projectId, { name, focus })
    const chat = await this.ensureChat(expert.id)
    await this.withdrawProposals(projectId, [expert.focus, expert.name])
    return { expert: this.summary(this.get(expert.id)!), created, chatRecreated: chat.recreated }
  }

  /** Whether the expert's chat has been started: it has had a message sent into it. */
  isInitiated(expertId: string) {
    const expert = this.get(expertId)
    const chat = expert ? this.deps.store.getChat(expert.chatId) : null
    return Boolean(chat && !chat.deletedAt && (chat.hasMessages || chat.lastMessageAt))
  }

  /** Every chat that belongs to an expert or to a Head of Product. */
  chatIds() {
    return [...this.data.experts.map((expert) => expert.chatId), ...Object.values(this.data.heads)]
  }

  /**
   * Gives every expert whose chat is gone a new one. A chat made with no
   * message in it was once removed by the sweep for stale empty chats, which
   * left experts with a chat id that named nothing.
   */
  async repairChats() {
    let repaired = 0
    for (const expert of [...this.data.experts]) if ((await this.ensureChat(expert.id)).recreated) repaired += 1
    return repaired
  }

  /** The expert's chat, made again if it is gone. */
  ensureChat(expertId: string) {
    return this.serialize(async () => {
      const expert = this.get(expertId)
      if (!expert) throw new Error("Expert not found")
      const chat = this.deps.store.getChat(expert.chatId)
      if (chat && !chat.deletedAt) return { chatId: expert.chatId, recreated: false }
      const { result } = await this.deps.chatCommands.create(expert.expertProjectId)
      await this.deps.store.renameChat(result.chatId, expert.name)
      expert.chatId = result.chatId
      expert.updatedAt = this.now()
      await this.save()
      this.deps.onChange(expert.projectId)
      return { chatId: result.chatId, recreated: true }
    })
  }

  private withdrawProposals(projectId: string, matches: readonly string[]) {
    return this.serialize(async () => {
      const wanted = new Set(matches.map(normalize))
      const before = this.data.proposals.length
      this.data.proposals = this.data.proposals.filter((proposal) =>
        !(proposal.projectId === projectId && (wanted.has(normalize(proposal.focus)) || wanted.has(normalize(proposal.name)))))
      if (this.data.proposals.length === before) return
      await this.save()
      this.deps.onChange(projectId)
    })
  }

  // ── Proposals ──────────────────────────────────────────────────────────

  propose(projectId: string, input: { name: string; focus: string; rationale?: string }) {
    return this.serialize(async () => {
      const name = input.name.trim()
      const focus = input.focus.trim()
      if (!name || !focus) throw new Error("A proposal needs a name and a focus.")
      const covered = this.data.experts.some((expert) => expert.projectId === projectId && normalize(expert.focus) === normalize(focus))
        || this.data.proposals.some((proposal) => proposal.projectId === projectId && normalize(proposal.focus) === normalize(focus))
      if (covered) throw new Error(`"${focus}" already has an expert or a pending proposal.`)
      const proposal = {
        id: crypto.randomUUID(),
        projectId,
        name,
        focus,
        ...(input.rationale?.trim() ? { rationale: input.rationale.trim() } : {}),
        createdAt: this.now(),
      }
      this.data.proposals.push(proposal)
      await this.save()
      this.deps.onChange(projectId)
      return proposal
    })
  }

  dismissProposal(projectId: string, proposalId: string) {
    return this.serialize(async () => {
      this.data.proposals = this.data.proposals.filter((proposal) => !(proposal.id === proposalId && proposal.projectId === projectId))
      await this.save()
      this.deps.onChange(projectId)
    })
  }

  /**
   * Closes proposals by id. An id may be cut to its first characters, as the
   * Experts page and `list_experts` show it, if that names one proposal. What
   * matched is closed; what did not is returned, so a caller sees a typo.
   */
  dismissProposals(projectId: string, refs: readonly string[]) {
    return this.serialize(async () => {
      const own = this.data.proposals.filter((proposal) => proposal.projectId === projectId)
      const dismissed: string[] = []
      const notFound: string[] = []
      for (const ref of new Set(refs.map((entry) => entry.trim()).filter(Boolean))) {
        const matches = own.filter((proposal) => proposal.id === ref || (ref.length >= 4 && proposal.id.startsWith(ref)))
        if (matches.length === 1) dismissed.push(matches[0]!.id)
        else notFound.push(ref)
      }
      if (dismissed.length > 0) {
        this.data.proposals = this.data.proposals.filter((proposal) => !(proposal.projectId === projectId && dismissed.includes(proposal.id)))
        await this.save()
        this.deps.onChange(projectId)
      }
      return { dismissed, notFound }
    })
  }

  async acceptProposal(projectId: string, proposalId: string) {
    const proposal = this.data.proposals.find((entry) => entry.id === proposalId && entry.projectId === projectId)
    if (!proposal) throw new Error("Proposal not found")
    const expert = await this.create(projectId, { name: proposal.name, focus: proposal.focus })
    await this.dismissProposal(projectId, proposalId)
    return expert
  }

  // ── Head of Product ────────────────────────────────────────────────────

  /** The project's Head of Product chat, made the first time it is asked for. */
  ensureHead(projectId: string) {
    return this.serialize(async () => {
      const project = this.deps.store.getProject(projectId)
      if (!project || project.deletedAt || project.kind) throw new Error("Project not found")
      const existing = this.data.heads[projectId]
      const chat = existing ? this.deps.store.getChat(existing) : null
      const alive = existing && chat && !chat.deletedAt ? existing : undefined
      if (alive && !this.deps.uniiChat) return alive
      const chatId = this.deps.uniiChat
        ? await this.deps.uniiChat(projectId, { title: HEAD_OF_PRODUCT_TITLE, ...(alive ? { adopt: alive } : {}) })
        : (await this.deps.chatCommands.create(projectId)).result.chatId
      if (!alive && !this.deps.uniiChat) await this.deps.store.renameChat(chatId, HEAD_OF_PRODUCT_TITLE)
      if (chatId === alive) return chatId
      if (this.deps.uniiChat) await this.deps.store.renameChat(chatId, HEAD_OF_PRODUCT_TITLE)
      this.data.heads[projectId] = chatId
      await this.save()
      this.deps.onChange(projectId)
      return chatId
    })
  }
}
