import { describe, expect, test } from "bun:test"
import { NODE_BYTES } from "./unii-memory"
import { claudeCliComplete, COMPACTION_MODEL, COMPACTION_SYSTEM, compactionModel, createSummarizer, type Turns } from "./unii-summarizer"

function scripted(replies: string[]) {
  const seen: Array<{ system: string; turns: Turns }> = []
  const complete = async (system: string, turns: Turns) => {
    seen.push({ system, turns: turns.map((turn) => ({ ...turn })) })
    return replies[Math.min(seen.length - 1, replies.length - 1)]!
  }
  return { complete, seen }
}

describe("createSummarizer", () => {
  test("a leaf task names the message, shows the ruler and wraps the text as data", async () => {
    const { complete, seen } = scripted(["short"])
    expect(await createSummarizer(complete)({ type: "leaf", id: 7, kind: "user", text: "please fix the login bug" })).toBe("short")
    const prompt = seen[0]!.turns[0]!.content
    expect(prompt).toContain("message 7 (written by: user)")
    expect(prompt).toContain("-".repeat(NODE_BYTES))
    expect(prompt).toContain("<input>\nplease fix the login bug\n</input>")
    expect(seen[0]!.system).toBe(COMPACTION_SYSTEM)
  })

  test("a merge task carries both lines under their names", async () => {
    const { complete, seen } = scripted(["merged"])
    await createSummarizer(complete)({ type: "merge", a: { id: 0, n: 2, text: "A" }, b: { id: 2, n: 2, text: "B" } })
    expect(seen[0]!.turns[0]!.content).toContain("<input>\n0+2|A\n2+2|B\n</input>")
  })

  test("a reply that is too long is shown where it was cut and asked again", async () => {
    const long = "x".repeat(NODE_BYTES + 100)
    const { complete, seen } = scripted([long, "fits"])
    expect(await createSummarizer(complete)({ type: "leaf", id: 0, kind: "unii", text: "t" })).toBe("fits")
    expect(seen).toHaveLength(2)
    const retry = seen[1]!.turns
    expect(retry.map((turn) => turn.role)).toEqual(["user", "assistant", "user"])
    expect(retry[2]!.content).toContain(`${NODE_BYTES + 100} bytes`)
    expect(retry[2]!.content).toContain("x".repeat(NODE_BYTES))
  })

  test("after five tries the shortest reply is kept", async () => {
    const { complete, seen } = scripted(["a".repeat(900), "b".repeat(700), "c".repeat(800), "d".repeat(950), "e".repeat(750)])
    expect(await createSummarizer(complete)({ type: "leaf", id: 0, kind: "user", text: "t" })).toBe("b".repeat(700))
    expect(seen).toHaveLength(5)
  })

  test("an empty reply is an error, not a node", async () => {
    const { complete } = scripted(["  "])
    await expect(createSummarizer(complete)({ type: "leaf", id: 0, kind: "user", text: "t" })).rejects.toThrow("nothing")
  })
})

describe("claudeCliComplete", () => {
  test("puts the system text and the conversation in one prompt and reads the line", async () => {
    let prompt = ""
    const complete = claudeCliComplete(async (args) => { prompt = args.prompt; return { line: "from cli" } })
    expect(await complete("SYS", [{ role: "user", content: "do it" }, { role: "assistant", content: "too long" }, { role: "user", content: "shorter" }])).toBe("from cli")
    expect(prompt).toContain("SYS")
    expect(prompt).toContain("TASK:\ndo it")
    expect(prompt).toContain("YOUR EARLIER REPLY:\ntoo long")
  })

  test("a call that returns nothing is an error", async () => {
    await expect(claudeCliComplete(async () => null)("S", [{ role: "user", content: "x" }])).rejects.toThrow("no line")
  })
})

describe("compactionModel", () => {
  test("an explicit model wins, then Claude Code's Haiku, then the default", () => {
    expect(compactionModel({ KANNA_UNII_MODEL: "my-haiku", ANTHROPIC_DEFAULT_HAIKU_MODEL: "proxy-haiku" })).toBe("my-haiku")
    expect(compactionModel({ ANTHROPIC_DEFAULT_HAIKU_MODEL: "proxy-haiku" })).toBe("proxy-haiku")
    expect(compactionModel({})).toBe(COMPACTION_MODEL)
  })
})
