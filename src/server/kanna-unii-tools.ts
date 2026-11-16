import { z } from "zod"
import type { KannaToolDefinition, KannaToolResult } from "./kanna-tools"
import type { UniiService } from "./unii"

/** How a UniiChat reads its own memory. See `unii.ts`. */

function reply(text: string): KannaToolResult {
  return { content: [{ type: "text", text }] }
}

function unii(context: { unii?: UniiService }) {
  if (!context.unii) throw new Error("zoom and date are not available in this session.")
  return context.unii
}

const zoom = z.strictObject({
  id: z.number().int().min(0).describe("The first message of the line, as in id+n."),
  n: z.number().int().min(1).describe("How many messages the line covers, as in id+n. 1 gives the whole message."),
})

const date = z.strictObject({
  id: z.number().int().min(0),
})

export const UNII_TOOLS: readonly KannaToolDefinition[] = [
  {
    name: "zoom",
    description: "UniiChat only. Open a line of the memory view: id+n becomes its two halves, each a line of the same kind. With n of 1 it returns the whole message.",
    schema: zoom,
    async execute(input, context) {
      const { id, n } = zoom.parse(input)
      return reply(await unii(context).zoom(context.chatId, id, n))
    },
  },
  {
    name: "date",
    description: "UniiChat only. When a message in the memory was written, as an ISO timestamp.",
    schema: date,
    async execute(input, context) {
      return reply(await unii(context).date(context.chatId, date.parse(input).id))
    },
  },
]
