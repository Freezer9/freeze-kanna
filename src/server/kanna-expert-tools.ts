import { z } from "zod"
import type { KannaToolDefinition, KannaToolResult } from "./kanna-tools"
import type { ExpertService } from "./experts"
import type { ChatOrchestrator } from "./orchestrator"

/**
 * The expert tools: what the Head of Product and the experts do with each
 * other. The rules live in `experts.ts`; these are the schemas and the words
 * the model reads. Only the Head of a project hands out, reviews and approves
 * work; any chat of the project can list the experts and propose one.
 *
 * Flat schemas, as in `kanna-orchestration-tools.ts`.
 */

function reply(value: unknown): KannaToolResult & { transcriptContent: unknown } {
  return { content: [{ type: "text", text: JSON.stringify(value) }], transcriptContent: value }
}

/** The model an expert's first task runs on, as Claude's own alias: the harness resolves it to the newest Sonnet. */
export const EXPERT_FIRST_MODEL = "sonnet"

interface Context {
  chatId: string
  experts?: ExpertService
  orchestration?: ChatOrchestrator
}

function services(context: Context) {
  if (!context.experts || !context.orchestration) throw new Error("The expert tools are not available in this session.")
  return { experts: context.experts, orchestration: context.orchestration }
}

function headOnly(context: Context) {
  const { experts } = services(context)
  const projectId = experts.headProjectOf(context.chatId)
  if (!projectId) throw new Error("Only the project's Head of Product can do this.")
  return { experts, projectId }
}

/**
 * Hands an expert a task: working with that task on its card, and the message
 * in its chat. Adopted, so its report comes back to the Head, who is not "done"
 * while one is owed. If the send fails the expert is as it was.
 */
async function startTask(context: Context, experts: ExpertService, orchestration: ChatOrchestrator, expertId: string, task: string, model?: string) {
  // Its chat may have been lost while it sat empty; the task needs one to go into.
  await experts.ensureChat(expertId)
  // An expert starts on Sonnet, not on whatever the account's default is (often
  // the dearest model). The Head names another model for a task that needs it,
  // and the expert keeps the model its last turn ran with from then on.
  const run: { provider?: "claude"; model?: string } = model?.trim()
    ? { provider: "claude", model: model.trim() }
    : experts.isInitiated(expertId) ? {} : { provider: "claude", model: EXPERT_FIRST_MODEL }
  const expert = experts.get(expertId)
  if (!expert) throw new Error("Expert not found")
  // `expert` is the live record: what it was must be read before it changes.
  const previous = { status: expert.status, currentTask: expert.currentTask }
  await experts.setStatus(expert.id, "working", task.length > 200 ? `${task.slice(0, 197)}...` : task)
  try {
    return await orchestration.sendMessage(context.chatId, { chatId: expert.chatId, message: task, adopt: true, ...run })
  } catch (error) {
    await experts.setStatus(expert.id, previous.status, previous.currentTask ?? null)
    throw error
  }
}

function requireExpert(experts: ExpertService, projectId: string, ref: string) {
  const expert = experts.find(projectId, ref)
  if (!expert) throw new Error(`No expert "${ref}" in this project. list_experts shows them.`)
  return expert
}

const listExperts = z.strictObject({})

const proposeExpert = z.strictObject({
  name: z.string().min(1).describe("A short name for the expert, also its branch name."),
  focus: z.string().min(1).describe("The one feature or area it owns. A project has one expert per focus."),
  rationale: z.string().optional().describe("Why this area deserves its own expert."),
})

const dismissProposal = z.strictObject({
  proposals: z.array(z.string().min(1)).min(1).describe("Proposal ids from list_experts. The first 8 characters are enough when they name one proposal."),
})

const modelField = z.string().optional().describe("A Claude model, such as opus. By default an expert's first task runs on sonnet and later ones on the model its last turn used. Name a stronger one only for a task that needs it.")

const createExpert = z.strictObject({
  name: z.string().min(1).describe("A short name for the expert, also its branch name."),
  focus: z.string().min(1).describe("The one feature or area it owns. A project has one expert per focus."),
  task: z.string().optional().describe("Its first task, with the goal, what done means and what to report. Given, the expert starts at once. Left out, it is made and waits for assign_expert_task."),
  model: modelField,
})

const assignExpertTask = z.strictObject({
  expert: z.string().min(1).describe("The expert's name or id."),
  task: z.string().min(1).describe("The task. The expert sees nothing else of your conversation, so say what it needs: the goal, where to look, what done means, and what to report."),
  model: modelField,
})

const reviewExpert = z.strictObject({
  expert: z.string().min(1),
})

const requestChanges = z.strictObject({
  expert: z.string().min(1),
  feedback: z.string().min(1).describe("What is wrong or missing, specifically. The expert continues from its own earlier work."),
})

const approveExpert = z.strictObject({
  expert: z.string().min(1),
})

const hcomSend = z.strictObject({
  to: z.string().min(1).describe("The recipient's hcom name: an expert's hcomName from list_experts, or `head`."),
  message: z.string().min(1),
  intent: z.enum(["request", "inform", "ack"]).optional().describe("request: you need an answer. inform: no answer needed. ack: this is the answer."),
  thread: z.string().optional().describe("A short id (letters, digits, - and _) to keep one conversation together."),
})

export const EXPERT_TOOLS: readonly KannaToolDefinition[] = [
  {
    name: "list_experts",
    description: "List this project's experts: name, focus, branch, status and current task, with the pending proposals and the Head of Product's chat id.",
    schema: listExperts,
    async execute(_input, context) {
      const { experts } = services(context)
      return reply(experts.snapshot(experts.projectOfChat(context.chatId)))
    },
  },
  {
    name: "propose_expert",
    description: "Suggest a new expert for a feature of this project. Nothing is created: the user accepts or dismisses the proposal in Kanna.",
    schema: proposeExpert,
    async execute(input, context) {
      const { experts } = services(context)
      return reply(await experts.propose(experts.projectOfChat(context.chatId), proposeExpert.parse(input)))
    },
  },
  {
    name: "dismiss_proposal",
    description: "Withdraw pending expert proposals that no longer fit, for example ones replaced by a better split. Returns what was dismissed and any id that matched nothing. Nothing is created or removed besides the proposals.",
    schema: dismissProposal,
    async execute(input, context) {
      const { experts } = services(context)
      const { projectId } = headOnly(context)
      return reply(await experts.dismissProposals(projectId, dismissProposal.parse(input).proposals))
    },
  },
  {
    name: "create_expert",
    description: "Make an expert for a feature of this project: its own git worktree and branch, and its own chat. With a task it starts at once; without one it waits. If the project already has an expert for that feature, it is not made again: its chat is started with the task if it had not been started yet, and left alone if it had (use assign_expert_task to give it more). Returns whether it was made, and whether its chat was started.",
    schema: createExpert,
    async execute(input, context) {
      const { experts, orchestration } = services(context)
      const { projectId } = headOnly(context)
      const { name, focus, task, model } = createExpert.parse(input)
      const { expert, created, chatRecreated } = await experts.ensureExpert(projectId, { name, focus })
      const alreadyStarted = experts.isInitiated(expert.id)
      if (!task?.trim() || alreadyStarted) {
        return reply({
          expert: expert.name,
          hcomName: expert.hcomName,
          created,
          chatRecreated,
          started: false,
          note: !task?.trim()
            ? "Its chat is made and waiting. assign_expert_task gives it a task."
            : "Its chat was already started, so the task was not sent. assign_expert_task sends it.",
        })
      }
      const sent = await startTask(context, experts, orchestration, expert.id, task, model)
      return reply({ expert: expert.name, hcomName: expert.hcomName, created, chatRecreated, started: sent.started })
    },
  },
  {
    name: "assign_expert_task",
    description: "Give an expert a task. It starts at once, in its own worktree and branch. Its reply arrives here as a message when its turn ends; then review_expert and either approve_expert or request_changes.",
    schema: assignExpertTask,
    async execute(input, context) {
      const { experts, orchestration } = services(context)
      const { projectId } = headOnly(context)
      const { expert: ref, task, model } = assignExpertTask.parse(input)
      const expert = requireExpert(experts, projectId, ref)
      const sent = await startTask(context, experts, orchestration, expert.id, task, model)
      return reply({ expert: expert.name, status: "working", started: sent.started })
    },
  },
  {
    name: "review_expert",
    description: "See what an expert produced: its branch's commits and diff against the base branch, and the files not committed yet. Read the code itself in the expert's worktree, and run its tests there, before you approve.",
    schema: reviewExpert,
    async execute(input, context) {
      const { experts } = services(context)
      const { projectId } = headOnly(context)
      const expert = requireExpert(experts, projectId, reviewExpert.parse(input).expert)
      return reply({ ...(await experts.review(expert.id)), worktreePath: expert.worktreePath, chatId: expert.chatId })
    },
  },
  {
    name: "request_changes",
    description: "Send an expert's work back with what to fix. It continues from where it was, and its next reply arrives here.",
    schema: requestChanges,
    async execute(input, context) {
      const { experts, orchestration } = services(context)
      const { projectId } = headOnly(context)
      const { expert: ref, feedback } = requestChanges.parse(input)
      const expert = requireExpert(experts, projectId, ref)
      const previous = { status: expert.status, currentTask: expert.currentTask }
      await experts.setStatus(expert.id, "working", `Changes: ${feedback.length > 190 ? `${feedback.slice(0, 187)}...` : feedback}`)
      try {
        const sent = await orchestration.sendMessage(context.chatId, { chatId: expert.chatId, message: `Changes requested on your work:\n\n${feedback}`, adopt: true })
        return reply({ expert: expert.name, status: "working", started: sent.started })
      } catch (error) {
        await experts.setStatus(expert.id, previous.status, previous.currentTask ?? null)
        throw error
      }
    },
  },
  {
    name: "approve_expert",
    description: "Mark an expert's work as accepted. It does not merge: the user merges the expert's branch.",
    schema: approveExpert,
    async execute(input, context) {
      const { experts } = services(context)
      const { projectId } = headOnly(context)
      const expert = requireExpert(experts, projectId, approveExpert.parse(input).expert)
      await experts.setStatus(expert.id, "done", null)
      return reply({ expert: expert.name, status: "done", branch: expert.branch, baseBranch: expert.baseBranch })
    },
  },
  {
    name: "hcom_send",
    description: "Message another expert or the Head of Product over hcom, from this chat's own hcom name. It arrives in their chat as a message starting \"[hcom]\". For quick questions and heads-ups between experts; tasks and reviews go through the Head's tools.",
    schema: hcomSend,
    async execute(input, context) {
      const { experts } = services(context)
      const { to, message, intent, thread } = hcomSend.parse(input)
      await experts.sendHcom(context.chatId, { to, text: message, intent, thread })
      return reply({ sent: true, to })
    },
  },
]
