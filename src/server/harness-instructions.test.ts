import { describe, expect, test } from "bun:test"
import { KANNA_CHAT_LINK_INSTRUCTIONS } from "../shared/chat-links"
import { buildKannaSystemInstructions, buildKannaSystemMessage, KANNA_ORCHESTRATION_INSTRUCTIONS, KANNA_VISUALIZATION_INSTRUCTIONS } from "./harness-instructions"
import { KANNA_TOOL_NAMES } from "./kanna-tools"
import { SHOW_VISUALIZATION_TOOL } from "./kanna-visualization-tool"
import { KANNA_VISUALIZATION_SKILL_INSTRUCTIONS } from "./visualization-instructions"

describe("buildKannaSystemInstructions", () => {
  test("carries the chat-link rules and no commit or PR branding", () => {
    const instructions = buildKannaSystemInstructions()
    expect(instructions).toContain(KANNA_CHAT_LINK_INSTRUCTIONS)
    expect(instructions).not.toContain("kanna.sh")
    expect(instructions).not.toContain("Shipped with Kanna")
    expect(instructions).not.toContain("Co-Authored-By")
  })

  test("adds the cowork rules and folder only for a cowork chat", () => {
    expect(buildKannaSystemInstructions()).not.toContain("# Cowork")

    const instructions = buildKannaSystemInstructions({ coworkDir: "/home/kanna/Coworks/report-1a2b3c4d" })
    expect(instructions).toContain("# Cowork")
    expect(instructions).toContain("artifacts/")
    expect(instructions).toContain("memory/")
    expect(instructions).toContain("/home/kanna/Coworks/report-1a2b3c4d")
    expect(buildKannaSystemMessage({ tools: false, coworkDir: "/x" })).toContain("# Cowork")
  })

  test("explains the chat tools only to a harness that has them", () => {
    expect(buildKannaSystemInstructions()).toContain(KANNA_ORCHESTRATION_INSTRUCTIONS)
    expect(buildKannaSystemInstructions({ tools: false })).not.toContain("create_chat")
    expect(buildKannaSystemMessage({ tools: false })).not.toContain("create_chat")
  })

  test("names only tools that exist", () => {
    const named = [...KANNA_ORCHESTRATION_INSTRUCTIONS.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]!)
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) {
      if (name === "kanna" || name.startsWith("mcp__")) continue
      expect(KANNA_TOOL_NAMES).toContain(name)
    }
  })
})

describe("buildKannaSystemMessage", () => {
  test("wraps the instructions for the no-append-hook providers", () => {
    const message = buildKannaSystemMessage()
    expect(message.startsWith("<system-message>")).toBe(true)
    expect(message.endsWith("</system-message>")).toBe(true)
    expect(message).toContain(buildKannaSystemInstructions())
  })
})


test("visualization instructions reach tool-enabled harnesses and prefer native inline results", () => {
  const instructions = buildKannaSystemInstructions()
  expect(instructions).toContain(KANNA_VISUALIZATION_INSTRUCTIONS)
  expect(instructions).toContain("show_visualization")
  expect(instructions).toContain("show_chart tool is retired")
  expect(instructions).toContain("do not generate charts or diagrams as PNGs")
  expect(instructions).toContain(KANNA_VISUALIZATION_SKILL_INSTRUCTIONS)
  expect(SHOW_VISUALIZATION_TOOL.description).toContain(KANNA_VISUALIZATION_SKILL_INSTRUCTIONS)
  expect(buildKannaSystemMessage()).toContain(KANNA_VISUALIZATION_INSTRUCTIONS)
  expect(buildKannaSystemInstructions({ tools: false })).not.toContain("show_visualization")
})
