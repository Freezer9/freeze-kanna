import { describe, expect, test } from "bun:test"
import type { PlaneProjectSummary } from "../../../shared/plane"
import { filterProjects, formatAge, planeProjectUrl, projectGlyph } from "./projects"

function project(overrides: Partial<PlaneProjectSummary> & { name: string }): PlaneProjectSummary {
  return { id: overrides.name, identifier: overrides.name.slice(0, 3).toUpperCase(), description: "", emoji: null, archived: false, ...overrides }
}

describe("filterProjects", () => {
  const projects = [
    project({ name: "Pulse", identifier: "PULSE", description: "Pressure monitoring" }),
    project({ name: "Auth Portal", identifier: "AUTH", description: "One gate system" }),
    project({ name: "Old Thing", identifier: "OLD", archived: true }),
    project({ name: "Admin Panel", identifier: "ADMIN" }),
  ]

  test("hides archived projects and sorts by name", () => {
    expect(filterProjects(projects, "").map((entry) => entry.name)).toEqual(["Admin Panel", "Auth Portal", "Pulse"])
  })

  test("matches every word in the name, the prefix or the description", () => {
    expect(filterProjects(projects, "auth").map((entry) => entry.name)).toEqual(["Auth Portal"])
    expect(filterProjects(projects, "gate one").map((entry) => entry.name)).toEqual(["Auth Portal"])
    expect(filterProjects(projects, "pulse pressure").map((entry) => entry.name)).toEqual(["Pulse"])
    expect(filterProjects(projects, "zzz")).toEqual([])
  })

  test("an archived project stays hidden even when it matches", () => {
    expect(filterProjects(projects, "old")).toEqual([])
  })
})

describe("projectGlyph", () => {
  test("turns a stored code point into its emoji, keeps a character, and falls back to initials", () => {
    expect(projectGlyph({ emoji: "128640", name: "Rocket" })).toBe(String.fromCodePoint(128640))
    expect(projectGlyph({ emoji: String.fromCodePoint(128640), name: "Rocket" })).toBe(String.fromCodePoint(128640))
    expect(projectGlyph({ emoji: null, name: "Auth Portal" })).toBe("AP")
    expect(projectGlyph({ emoji: "  ", name: "Pulse" })).toBe("P")
    expect(projectGlyph({ emoji: "9999999", name: "Bad Code" })).toBe("BC")
  })
})

describe("formatAge", () => {
  test("says how old an answer is", () => {
    const now = 1_000_000_000
    expect(formatAge(null, now)).toBe("")
    expect(formatAge(now - 1_000, now)).toBe("just now")
    expect(formatAge(now - 12_000, now)).toBe("12s ago")
    expect(formatAge(now - 180_000, now)).toBe("3 min ago")
    expect(formatAge(now - 3 * 3_600_000, now)).toBe("3 h ago")
    expect(formatAge(now + 5_000, now)).toBe("just now")
  })
})

describe("planeProjectUrl", () => {
  test("builds the project's issue list from a work item's address", () => {
    expect(planeProjectUrl([{ url: "https://plane.example.com/acme/browse/HOR-533/" }], "p-1")).toBe("https://plane.example.com/acme/projects/p-1/issues/")
    expect(planeProjectUrl([{ url: "https://plane.example.com/acme/browse/HOR-533" }], "p-1")).toBe("https://plane.example.com/acme/projects/p-1/issues/")
  })

  test("is null when no item has an address of that shape", () => {
    expect(planeProjectUrl([], "p-1")).toBeNull()
    expect(planeProjectUrl([{ url: "javascript:alert(1)" }, { url: "https://plane.example.com/elsewhere" }], "p-1")).toBeNull()
  })
})
