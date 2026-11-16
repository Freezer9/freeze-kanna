import { describe, expect, test } from "bun:test"
import type { ExpertSummary } from "../shared/types"
import type { ExpertService } from "./experts"
import { EXPERT_TOOLS } from "./kanna-expert-tools"
import type { ChatOrchestrator } from "./orchestrator"

function tool(name: string) {
  return EXPERT_TOOLS.find((entry) => entry.name === name)!
}

function setup(options?: { sendFails?: boolean; existing?: boolean; initiated?: boolean }) {
  const expert: ExpertSummary = {
    id: "e1", projectId: "proj", expertProjectId: "xp", chatId: "expert-chat", name: "Billing", focus: "Invoices",
    branch: "expert/billing", baseBranch: "main", worktreePath: "/w/billing", status: "idle", updatedAt: 1,
  }
  const statuses: Array<[string, string | null | undefined]> = []
  const sent: unknown[] = []
  const hcomSent: unknown[] = []
  const dismissed: unknown[] = []
  const ensured: unknown[] = []
  const chatEnsured: string[] = []
  const experts = {
    headProjectOf: (chatId: string) => (chatId === "head" ? "proj" : undefined),
    projectOfChat: () => "proj",
    parentProjectId: (id: string) => id,
    snapshot: () => ({ projectId: "proj", experts: [expert], proposals: [] }),
    get: (id: string) => (id === "e1" ? expert : undefined),
    async ensureChat(id: string) { chatEnsured.push(id); return { chatId: expert.chatId, recreated: false } },
    async ensureExpert(_projectId: string, input: { name: string; focus: string }) { ensured.push(input); return { expert: { ...expert, hcomName: "billing" }, created: options?.existing !== true, chatRecreated: false } },
    isInitiated: () => options?.initiated === true,
    find: (_projectId: string, ref: string) => (ref === "Billing" || ref === "e1" ? expert : undefined),
    async setStatus(_id: string, status: ExpertSummary["status"], task?: string | null) {
      statuses.push([status, task])
      expert.status = status
      return expert
    },
    async propose(_projectId: string, input: unknown) { return { id: "pr1", ...(input as object) } },
    async dismissProposals(projectId: string, refs: string[]) { dismissed.push({ projectId, refs }); return { dismissed: refs, notFound: [] } },
    async sendHcom(chatId: string, message: unknown) { hcomSent.push({ chatId, message }) },
    async review() { return { expert, commits: ["abc add b"], diffStat: "b.txt | 1 +", uncommitted: [] } },
  } as unknown as ExpertService
  const orchestration = {
    async sendMessage(actor: string, input: unknown) {
      if (options?.sendFails) throw new Error("boom")
      sent.push({ actor, input })
      return { started: true }
    },
  } as unknown as ChatOrchestrator
  const run = (name: string, input: unknown, chatId = "head") => tool(name).execute(input as Record<string, unknown>, {
    chatId, cwd: "/", signal: new AbortController().signal, requestInput: async () => "", experts, orchestration,
  })
  return { run, statuses, sent, hcomSent, dismissed, ensured, chatEnsured, expert }
}

describe("expert tools", () => {
  test("assign sends the task to the expert's chat, adopted, and marks it working", async () => {
    const { run, statuses, sent } = setup()
    const result = await run("assign_expert_task", { expert: "Billing", task: "Add the invoice list" })
    expect(sent).toEqual([{ actor: "head", input: { chatId: "expert-chat", message: "Add the invoice list", adopt: true, provider: "claude", model: "sonnet" } }])
    expect(statuses).toEqual([["working", "Add the invoice list"]])
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ expert: "Billing", status: "working", started: true })
  })

  test("an expert's first task runs on sonnet; a task to one already started names no model", async () => {
    const first = setup({ initiated: false })
    await first.run("assign_expert_task", { expert: "Billing", task: "One" })
    expect(first.sent).toEqual([{ actor: "head", input: expect.objectContaining({ provider: "claude", model: "sonnet" }) }])

    const later = setup({ initiated: true })
    await later.run("assign_expert_task", { expert: "Billing", task: "Two" })
    expect(later.sent).toEqual([{ actor: "head", input: { chatId: "expert-chat", message: "Two", adopt: true } }])
  })

  test("the Head can name a stronger model for a task, first or not", async () => {
    for (const initiated of [false, true]) {
      const { run, sent } = setup({ initiated })
      await run("assign_expert_task", { expert: "Billing", task: "Hard one", model: "opus" })
      expect(sent).toEqual([{ actor: "head", input: expect.objectContaining({ provider: "claude", model: "opus" }) }])
    }
  })

  test("create_expert's first task runs on sonnet too", async () => {
    const { run, sent } = setup()
    await run("create_expert", { name: "Billing", focus: "Invoices", task: "Go" })
    expect(sent).toEqual([{ actor: "head", input: expect.objectContaining({ provider: "claude", model: "sonnet" }) }])
  })

  test("a task makes sure the expert has a chat to go into first", async () => {
    const { run, chatEnsured } = setup()
    await run("assign_expert_task", { expert: "Billing", task: "Do it" })
    expect(chatEnsured).toEqual(["e1"])
  })

  test("a failed send puts the status back", async () => {
    const { run, statuses } = setup({ sendFails: true })
    await expect(run("assign_expert_task", { expert: "Billing", task: "x" })).rejects.toThrow("boom")
    expect(statuses.map(([status]) => status)).toEqual(["working", "idle"])
  })

  test("only the Head of Product assigns, reviews, requests changes and approves", async () => {
    const { run } = setup()
    for (const [name, input] of [
      ["assign_expert_task", { expert: "Billing", task: "x" }],
      ["review_expert", { expert: "Billing" }],
      ["request_changes", { expert: "Billing", feedback: "x" }],
      ["approve_expert", { expert: "Billing" }],
    ] as const) {
      await expect(run(name, input, "someone-else")).rejects.toThrow("Head of Product")
    }
  })

  test("request_changes sends the feedback back to the same expert", async () => {
    const { run, sent, statuses } = setup()
    await run("request_changes", { expert: "e1", feedback: "Handle empty invoices" })
    expect(JSON.stringify(sent)).toContain("Handle empty invoices")
    expect(statuses[0]![0]).toBe("working")
  })

  test("approve marks it done and clears the task", async () => {
    const { run, statuses } = setup()
    await run("approve_expert", { expert: "Billing" })
    expect(statuses).toEqual([["done", null]])
  })

  test("an unknown expert is named", async () => {
    const { run } = setup()
    await expect(run("review_expert", { expert: "Nobody" })).rejects.toThrow('No expert "Nobody"')
  })

  test("any chat can list experts and propose one", async () => {
    const { run } = setup()
    expect(JSON.parse((await run("list_experts", {}, "expert-chat")).content[0]!.text).experts).toHaveLength(1)
    expect(JSON.parse((await run("propose_expert", { name: "Search", focus: "Search" }, "expert-chat")).content[0]!.text)).toMatchObject({ id: "pr1" })
  })

  test("only the Head can dismiss proposals, and it can do several at once", async () => {
    const { run, dismissed } = setup()
    await expect(run("dismiss_proposal", { proposals: ["f9fe230d"] }, "expert-chat")).rejects.toThrow("Head of Product")
    const result = await run("dismiss_proposal", { proposals: ["f9fe230d", "4e13a618"] })
    expect(dismissed).toEqual([{ projectId: "proj", refs: ["f9fe230d", "4e13a618"] }])
    expect(JSON.parse(result.content[0]!.text)).toEqual({ dismissed: ["f9fe230d", "4e13a618"], notFound: [] })
  })

  test("create_expert makes the expert and, given a task, starts its chat", async () => {
    const { run, ensured, sent, statuses } = setup()
    const result = await run("create_expert", { name: "Billing", focus: "Invoices", task: "Build the invoice list" })
    expect(ensured).toEqual([{ name: "Billing", focus: "Invoices" }])
    expect(sent).toEqual([{ actor: "head", input: { chatId: "expert-chat", message: "Build the invoice list", adopt: true, provider: "claude", model: "sonnet" } }])
    expect(statuses).toEqual([["working", "Build the invoice list"]])
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ expert: "Billing", created: true, started: true })
  })

  test("create_expert without a task leaves the chat made and waiting", async () => {
    const { run, sent } = setup()
    const result = JSON.parse((await run("create_expert", { name: "Billing", focus: "Invoices" })).content[0]!.text)
    expect(sent).toEqual([])
    expect(result).toMatchObject({ created: true, started: false })
    expect(result.note).toContain("assign_expert_task")
  })

  test("create_expert for an expert that exists starts its chat only if it was not started", async () => {
    const fresh = setup({ existing: true, initiated: false })
    expect(JSON.parse((await fresh.run("create_expert", { name: "Billing", focus: "Invoices", task: "Go" })).content[0]!.text)).toMatchObject({ created: false, started: true })
    expect(fresh.sent).toHaveLength(1)

    const going = setup({ existing: true, initiated: true })
    const result = JSON.parse((await going.run("create_expert", { name: "Billing", focus: "Invoices", task: "Go" })).content[0]!.text)
    expect(going.sent).toEqual([])
    expect(result).toMatchObject({ created: false, started: false })
    expect(result.note).toContain("already started")
  })

  test("only the Head can create an expert", async () => {
    const { run, ensured } = setup()
    await expect(run("create_expert", { name: "X", focus: "Y" }, "expert-chat")).rejects.toThrow("Head of Product")
    expect(ensured).toEqual([])
  })

  test("hcom_send sends from this chat to the named peer", async () => {
    const { run, hcomSent } = setup()
    const result = await run("hcom_send", { to: "search", message: "which index do you use?", intent: "request" }, "expert-chat")
    expect(hcomSent).toEqual([{ chatId: "expert-chat", message: { to: "search", text: "which index do you use?", intent: "request", thread: undefined } }])
    expect(JSON.parse(result.content[0]!.text)).toEqual({ sent: true, to: "search" })
  })
})
