import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EventStore } from "./event-store"

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createTempDataDir() {
  const dir = await mkdtemp(join(tmpdir(), "kanna-cowork-store-"))
  tempDirs.push(dir)
  return dir
}

async function reopen(dataDir: string) {
  const store = new EventStore(dataDir)
  await store.initialize()
  return store
}

describe("cowork projects in the event store", () => {
  test("a project opened as a cowork keeps its kind across replay and compaction", async () => {
    const dataDir = await createTempDataDir()
    const store = await reopen(dataDir)
    const cowork = await store.openProject("/tmp/coworks/report-1a2b3c4d", "Report", "cowork")
    const project = await store.openProject("/tmp/project", "Project")

    expect(cowork.kind).toBe("cowork")
    expect(project.kind).toBeUndefined()

    const replayed = await reopen(dataDir)
    expect(replayed.getProject(cowork.id)?.kind).toBe("cowork")
    expect(replayed.getProject(project.id)?.kind).toBeUndefined()

    await replayed.compact()
    const fromSnapshot = await reopen(dataDir)
    expect(fromSnapshot.getProject(cowork.id)?.kind).toBe("cowork")
    expect(fromSnapshot.getProject(project.id)?.kind).toBeUndefined()
  })

  test("a project_opened written before coworks existed reads as an ordinary project", async () => {
    const dataDir = await createTempDataDir()
    await writeFile(join(dataDir, "projects.jsonl"), `${JSON.stringify({
      v: 2,
      type: "project_opened",
      timestamp: 100,
      projectId: "old-project",
      localPath: "/tmp/old-project",
      title: "Old project",
    })}\n`, "utf8")

    const store = await reopen(dataDir)
    const project = store.getProject("old-project")

    expect(project?.title).toBe("Old project")
    expect(project?.kind).toBeUndefined()
    expect(store.listProjects()).toHaveLength(1)
  })

  test("removing a cowork hides it without touching other projects", async () => {
    const dataDir = await createTempDataDir()
    const store = await reopen(dataDir)
    const cowork = await store.openProject("/tmp/coworks/a-11111111", "A", "cowork")
    const project = await store.openProject("/tmp/project", "Project")
    await store.createChat(cowork.id)

    await store.removeProject(cowork.id)

    expect(store.getProject(cowork.id)).toBeNull()
    expect(store.listProjects().map((entry) => entry.id)).toEqual([project.id])
  })
})
