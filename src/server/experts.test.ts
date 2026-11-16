import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { runGit } from "./diff-store"
import { ExpertService, HEAD_OF_PRODUCT_TITLE, isPathInExpertsRoot, type ExpertsDeps } from "./experts"

let dir: string
let repo: string
let root: string
let projects: Map<string, { id: string; localPath: string; kind?: string; deletedAt?: number }>
let chats: Map<string, { id: string; projectId: string; title: string; deletedAt?: number; hasMessages?: boolean }>
let changes: string[]
let service: ExpertService

async function git(args: string[], cwd = repo) {
  const result = await runGit(args, cwd)
  if (result.exitCode !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

function makeService(hcom?: ExpertsDeps["hcom"]) {
  return new ExpertService({
    hcom,
    filePath: path.join(dir, "experts.json"),
    root,
    store: {
      getProject: (id) => projects.get(id),
      getChat: (id) => chats.get(id),
      async openProject(localPath, _title, kind) {
        const project = { id: `p${projects.size + 1}`, localPath, ...(kind ? { kind } : {}) }
        projects.set(project.id, project)
        return project
      },
      async removeProject(id) {
        const project = projects.get(id)
        if (project) project.deletedAt = 1
      },
      async renameChat(id, title) {
        chats.get(id)!.title = title
      },
    },
    chatCommands: {
      async create(projectId) {
        const chat = { id: `c${chats.size + 1}`, projectId, title: "" }
        chats.set(chat.id, chat)
        return { result: { chatId: chat.id } }
      },
    },
    onChange: (projectId) => changes.push(projectId),
  })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "kanna-experts-"))
  repo = path.join(dir, "repo")
  root = path.join(dir, "experts-root")
  await Bun.$`mkdir -p ${repo}`.quiet()
  await git(["init", "-b", "main"])
  await git(["config", "user.email", "t@example.com"])
  await git(["config", "user.name", "T"])
  await writeFile(path.join(repo, "a.txt"), "a\n")
  await git(["add", "."])
  await git(["commit", "-m", "init"])
  projects = new Map([["proj", { id: "proj", localPath: repo }]])
  chats = new Map()
  changes = []
  service = makeService()
  await service.initialize()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("ExpertService.create", () => {
  test("makes a worktree on its own branch, an expert project and a chat", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })

    expect(expert.branch).toBe("expert/billing")
    expect(expert.baseBranch).toBe("main")
    expect(existsSync(path.join(expert.worktreePath, "a.txt"))).toBe(true)
    expect(isPathInExpertsRoot(expert.worktreePath, root)).toBe(true)
    expect(await git(["rev-parse", "--abbrev-ref", "HEAD"], expert.worktreePath)).toBe("expert/billing")
    expect(projects.get(expert.expertProjectId)?.kind).toBe("expert")
    expect(chats.get(expert.chatId)).toMatchObject({ projectId: expert.expertProjectId, title: "Billing" })
    expect(service.snapshot("proj").experts).toHaveLength(1)
    expect(changes).toContain("proj")
  })

  test("allows one expert per feature", async () => {
    await service.create("proj", { name: "Billing", focus: "Invoices" })
    await expect(service.create("proj", { name: "Other", focus: "  invoices " })).rejects.toThrow("one expert per feature")
    await expect(service.create("proj", { name: "BILLING", focus: "Taxes" })).rejects.toThrow("one expert per feature")
  })

  test("needs a git repository", async () => {
    const plain = path.join(dir, "plain")
    await Bun.$`mkdir -p ${plain}`.quiet()
    projects.set("plain", { id: "plain", localPath: plain })
    await expect(service.create("plain", { name: "A", focus: "B" })).rejects.toThrow("git repository")
  })

  test("is not for a project that is itself an expert's worktree", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await expect(service.create(expert.expertProjectId, { name: "X", focus: "Y" })).rejects.toThrow("ordinary project")
  })

  test("survives a restart", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    const reopened = makeService()
    await reopened.initialize()
    expect(reopened.list("proj")).toEqual([expert])
    expect(reopened.parentProjectId(expert.expertProjectId)).toBe("proj")
  })
})

describe("ExpertService.remove", () => {
  test("takes the worktree and the branch with it", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await service.remove(expert.id)

    expect(existsSync(expert.worktreePath)).toBe(false)
    expect(await git(["branch", "--list", "expert/billing"])).toBe("")
    expect(service.list("proj")).toEqual([])
    expect(projects.get(expert.expertProjectId)?.deletedAt).toBeDefined()
  })
})

describe("ensureExpert", () => {
  test("makes the expert once, and finds it the second time", async () => {
    const first = await service.ensureExpert("proj", { name: "Billing", focus: "Invoices" })
    expect(first).toMatchObject({ created: true, chatRecreated: false })
    const again = await service.ensureExpert("proj", { name: "billing", focus: "  invoices " })
    expect(again.created).toBe(false)
    expect(again.expert.id).toBe(first.expert.id)
    expect(service.list("proj")).toHaveLength(1)
  })

  test("an expert whose chat was deleted gets a new one in its worktree project", async () => {
    const { expert } = await service.ensureExpert("proj", { name: "Billing", focus: "Invoices" })
    chats.get(expert.chatId)!.deletedAt = 1

    const again = await service.ensureExpert("proj", { name: "Billing", focus: "Invoices" })

    expect(again).toMatchObject({ created: false, chatRecreated: true })
    expect(again.expert.chatId).not.toBe(expert.chatId)
    expect(chats.get(again.expert.chatId)).toMatchObject({ projectId: expert.expertProjectId, title: "Billing" })
    expect(service.hcomTargets("proj").map((target) => target.chatId)).toEqual([again.expert.chatId])
  })

  test("a proposal for the same feature is withdrawn, others are kept", async () => {
    await service.propose("proj", { name: "Billing", focus: "Invoices" })
    const other = await service.propose("proj", { name: "Search", focus: "Search" })
    await service.ensureExpert("proj", { name: "Billing", focus: "Invoices" })
    expect(service.snapshot("proj").proposals.map((proposal) => proposal.id)).toEqual([other.id])
  })

  test("repairChats gives each expert whose chat is gone a new one, and leaves the rest", async () => {
    const lost = await service.create("proj", { name: "Billing", focus: "Invoices" })
    const kept = await service.create("proj", { name: "Search", focus: "Search" })
    chats.delete(lost.chatId)

    expect(await service.repairChats()).toBe(1)

    const [billing, search] = service.list("proj")
    expect(billing!.chatId).not.toBe(lost.chatId)
    expect(chats.get(billing!.chatId)).toMatchObject({ projectId: lost.expertProjectId, title: "Billing" })
    expect(search!.chatId).toBe(kept.chatId)
    expect(await service.repairChats()).toBe(0)
  })

  test("chatIds lists every expert's chat and the Head's", async () => {
    const head = await service.ensureHead("proj")
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    expect(service.chatIds().sort()).toEqual([head, expert.chatId].sort())
  })

  test("a chat counts as started once a message has been sent into it", async () => {
    const { expert } = await service.ensureExpert("proj", { name: "Billing", focus: "Invoices" })
    expect(service.isInitiated(expert.id)).toBe(false)
    chats.get(expert.chatId)!.hasMessages = true
    expect(service.isInitiated(expert.id)).toBe(true)
  })

  test("a name the Head of Product holds is still refused", async () => {
    await expect(service.ensureExpert("proj", { name: "Head", focus: "X" })).rejects.toThrow("Head of Product")
  })
})

describe("sidebar links", () => {
  test("map an expert's worktree project to the project it works for, with its status and task", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await service.setStatus(expert.id, "working", "Add the invoice list")
    expect(service.sidebarLinks().get(expert.expertProjectId)).toEqual({
      parentProjectId: "proj",
      expert: { name: "Billing", focus: "Invoices", status: "working", task: "Add the invoice list" },
    })
    await service.setStatus(expert.id, "done", null)
    expect(service.sidebarLinks().get(expert.expertProjectId)!.expert).toEqual({ name: "Billing", focus: "Invoices", status: "done" })
  })
})

describe("status and review", () => {
  test("a working expert moves to review when its turn settles", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await service.setStatus(expert.id, "working", "Add invoice list")
    await service.handleChatSettled(expert.chatId)
    expect(service.get(expert.id)).toMatchObject({ status: "review", currentTask: "Add invoice list" })

    await service.handleChatSettled(expert.chatId)
    expect(service.get(expert.id)?.status).toBe("review")
  })

  test("review reports commits, diff and uncommitted files", async () => {
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await git(["config", "user.email", "t@example.com"], expert.worktreePath)
    await writeFile(path.join(expert.worktreePath, "b.txt"), "b\n")
    await git(["add", "."], expert.worktreePath)
    await git(["commit", "-m", "add b"], expert.worktreePath)
    await writeFile(path.join(expert.worktreePath, "c.txt"), "c\n")

    const review = await service.review(expert.id)
    expect(review.commits).toHaveLength(1)
    expect(review.commits[0]).toContain("add b")
    expect(review.diffStat).toContain("b.txt")
    expect(review.uncommitted).toEqual(["?? c.txt"])
  })
})

describe("proposals", () => {
  test("nothing is made until accepted", async () => {
    const proposal = await service.propose("proj", { name: "Search", focus: "Search", rationale: "Big area" })
    expect(service.snapshot("proj").proposals).toHaveLength(1)
    expect(service.list("proj")).toEqual([])

    const expert = await service.acceptProposal("proj", proposal.id)
    expect(expert.name).toBe("Search")
    expect(service.snapshot("proj").proposals).toEqual([])
  })

  test("a covered feature cannot be proposed again", async () => {
    await service.propose("proj", { name: "Search", focus: "Search" })
    await expect(service.propose("proj", { name: "S2", focus: "search" })).rejects.toThrow("already has")
  })

  test("several can be closed at once, by full id or its first characters, and a miss is reported", async () => {
    const a = await service.propose("proj", { name: "A", focus: "Alpha" })
    const b = await service.propose("proj", { name: "B", focus: "Beta" })
    const c = await service.propose("proj", { name: "C", focus: "Gamma" })

    const result = await service.dismissProposals("proj", [a.id, b.id.slice(0, 8), "zzzzzzzz", "ab"])

    expect(result).toEqual({ dismissed: [a.id, b.id], notFound: ["zzzzzzzz", "ab"] })
    expect(service.snapshot("proj").proposals.map((proposal) => proposal.id)).toEqual([c.id])
  })

  test("an id cut so short that it names two proposals closes neither, and another project's proposal is out of reach", async () => {
    projects.set("other", { id: "other", localPath: repo })
    const first = await service.propose("proj", { name: "A", focus: "Alpha" })
    const foreign = await service.propose("other", { name: "F", focus: "Foreign" })
    const result = await service.dismissProposals("proj", ["", foreign.id])
    expect(result).toEqual({ dismissed: [], notFound: [foreign.id] })
    expect(service.snapshot("proj").proposals.map((proposal) => proposal.id)).toEqual([first.id])
    expect(service.snapshot("other").proposals).toHaveLength(1)
  })

  test("can be dismissed", async () => {
    const proposal = await service.propose("proj", { name: "Search", focus: "Search" })
    await service.dismissProposal("proj", proposal.id)
    expect(service.snapshot("proj").proposals).toEqual([])
  })
})

describe("Head of Product", () => {
  test("one chat per project, reused", async () => {
    const first = await service.ensureHead("proj")
    expect(chats.get(first)?.title).toBe(HEAD_OF_PRODUCT_TITLE)
    expect(await service.ensureHead("proj")).toBe(first)
    expect(service.headProjectOf(first)).toBe("proj")
    expect(service.snapshot("proj").headChatId).toBe(first)
  })

  test("a deleted head is replaced", async () => {
    const first = await service.ensureHead("proj")
    chats.get(first)!.deletedAt = 1
    expect(await service.ensureHead("proj")).not.toBe(first)
  })
})

describe("hcom", () => {
  let sent: Array<{ projectId: string; message: { from: string; to: string; text: string; intent?: string; thread?: string } }>
  let available: boolean

  beforeEach(async () => {
    sent = []
    available = true
    service = makeService({
      status: () => ({ available, installCommand: "brew install aannoo/hcom/hcom" }),
      async send(projectId, message) { sent.push({ projectId, message }) },
    })
    await service.initialize()
  })

  test("an expert goes by its name flattened to what hcom accepts", async () => {
    const expert = await service.create("proj", { name: "Billing Team!", focus: "Invoices" })
    expect(expert.hcomName).toBe("billing_team")
    expect(service.list("proj")[0]!.hcomName).toBe("billing_team")
  })

  test("the Head of Product is `head`, and no expert may take that name", async () => {
    await expect(service.create("proj", { name: "Head", focus: "X" })).rejects.toThrow("Head of Product")
    await expect(service.create("proj", { name: "HEAD!", focus: "X" })).rejects.toThrow("Head of Product")
    const head = await service.ensureHead("proj")
    const expert = await service.create("proj", { name: "Billing", focus: "Invoices" })
    expect(service.hcomTargets("proj")).toEqual([{ name: "head", chatId: head }, { name: "billing", chatId: expert.chatId }])
    expect(service.chatOfHcomName("proj", "billing")).toBe(expert.chatId)
  })

  test("two names that flatten to the same hcom name are one expert too many", async () => {
    await service.create("proj", { name: "Billing Team", focus: "Invoices" })
    await expect(service.create("proj", { name: "billing_team", focus: "Taxes" })).rejects.toThrow("one expert per feature")
  })

  test("a message goes out under the sender's own hcom name", async () => {
    const billing = await service.create("proj", { name: "Billing", focus: "Invoices" })
    await service.sendHcom(billing.chatId, { to: "head", text: "done", intent: "inform" })
    expect(sent).toEqual([{ projectId: "proj", message: { from: "billing", to: "head", text: "done", intent: "inform" } }])
  })

  test("only an expert or the Head can send, and not to itself or to a name hcom would refuse", async () => {
    const billing = await service.create("proj", { name: "Billing", focus: "Invoices" })
    chats.set("plain", { id: "plain", projectId: "proj", title: "x" })
    await expect(service.sendHcom("plain", { to: "billing", text: "x" })).rejects.toThrow("Only an expert")
    await expect(service.sendHcom(billing.chatId, { to: "billing", text: "x" })).rejects.toThrow("itself")
    await expect(service.sendHcom(billing.chatId, { to: "Bill-ing", text: "x" })).rejects.toThrow("lowercase")
    expect(sent).toEqual([])
  })

  test("without hcom the send is refused and the snapshot says so", async () => {
    const billing = await service.create("proj", { name: "Billing", focus: "Invoices" })
    available = false
    await expect(service.sendHcom(billing.chatId, { to: "head", text: "x" })).rejects.toThrow("not installed")
    expect(service.snapshot("proj").hcom).toMatchObject({ available: false })
  })

  test("the role notice mentions hcom only when it is there", async () => {
    const billing = await service.create("proj", { name: "Billing", focus: "Invoices" })
    expect(service.buildTurnNotice(billing.chatId)).toContain("hcom_send")
    available = false
    expect(service.buildTurnNotice(billing.chatId)).not.toContain("hcom")
  })
})
