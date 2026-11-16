import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import path from "node:path"
import { createEmptyState } from "./events"
import { deriveLocalProjectsSnapshot, deriveSidebarData } from "./read-models"

const COWORK_PATH = path.join(homedir(), "Coworks", "report-1a2b3c4d")

function seededState() {
  const state = createEmptyState()
  state.projectsById.set("cowork", { id: "cowork", localPath: COWORK_PATH, title: "Report", createdAt: 1, updatedAt: 1, kind: "cowork" })
  state.projectsById.set("project", { id: "project", localPath: "/tmp/kanna-project", title: "Project", createdAt: 1, updatedAt: 1 })
  return state
}

describe("coworks in read models", () => {
  test("a cowork's sidebar group says so; a project's group does not", () => {
    const groups = deriveSidebarData(seededState(), new Map(), { nowMs: Date.now() }).projectGroups
    expect(groups.find((group) => group.groupKey === "cowork")?.kind).toBe("cowork")
    expect(groups.find((group) => group.groupKey === "project")).not.toHaveProperty("kind")
  })

  test("the project list leaves out saved coworks", () => {
    const snapshot = deriveLocalProjectsSnapshot(seededState(), [], "machine")
    expect(snapshot.projects.map((project) => project.localPath)).toEqual(["/tmp/kanna-project"])
  })

  test("the project list leaves out cowork folders that discovery finds from session history", () => {
    const snapshot = deriveLocalProjectsSnapshot(
      createEmptyState(),
      [
        { localPath: COWORK_PATH, title: "report-1a2b3c4d", modifiedAt: 5 },
        { localPath: path.join(homedir(), "Coworks", "deleted-9f9f9f9f"), title: "deleted", modifiedAt: 4 },
        { localPath: "/work/real-project", title: "real-project", modifiedAt: 3 },
      ],
      "machine",
    )
    expect(snapshot.projects.map((project) => project.localPath)).toEqual(["/work/real-project"])
  })

  test("a folder that only shares the Coworks name prefix is still a project", () => {
    const lookalike = path.join(homedir(), "Coworks-archive", "notes")
    const snapshot = deriveLocalProjectsSnapshot(createEmptyState(), [{ localPath: lookalike, title: "notes", modifiedAt: 1 }], "machine")
    expect(snapshot.projects.map((project) => project.localPath)).toEqual([lookalike])
  })
})
