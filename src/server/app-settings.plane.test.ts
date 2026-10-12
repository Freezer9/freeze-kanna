import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { DEFAULT_PLANE_BASE_URL, DEFAULT_PLANE_WORKSPACE } from "../shared/types"
import { AppSettingsManager, readAppSettingsSnapshot } from "./app-settings"

const KEY = "plane_api_SECRET_VALUE_123"
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempFile(contents?: unknown) {
  const dir = await mkdtemp(path.join(tmpdir(), "kanna-plane-settings-"))
  tempDirs.push(dir)
  const filePath = path.join(dir, "settings.json")
  if (contents !== undefined) await writeFile(filePath, typeof contents === "string" ? contents : JSON.stringify(contents), "utf8")
  return filePath
}

async function manager(contents?: unknown) {
  const instance = new AppSettingsManager(await tempFile(contents))
  await instance.initialize()
  return instance
}

describe("Plane settings", () => {
  test("a settings file written before Plane existed reads with the defaults and no key", async () => {
    const settings = await manager({ analyticsEnabled: true, githubActionsToken: "ghp_x" })
    expect(settings.getPlaneConfig()).toEqual({ baseUrl: DEFAULT_PLANE_BASE_URL, workspace: DEFAULT_PLANE_WORKSPACE, apiKey: "" })
    const snapshot = settings.getSnapshot()
    expect(snapshot.planeBaseUrl).toBeUndefined()
    expect(snapshot.planeWorkspace).toBeUndefined()
    expect(snapshot.planeApiKeySet).toBeUndefined()
    expect(snapshot.githubActionsToken).toBe("ghp_x")
    settings.dispose()
  })

  test("saves the address, workspace and key, and reads them back from the file", async () => {
    const settings = await manager()
    await settings.writePatch({ planeBaseUrl: "https://plane.example.com/", planeWorkspace: "acme", planeApiKey: KEY })
    expect(settings.getPlaneConfig()).toEqual({ baseUrl: "https://plane.example.com", workspace: "acme", apiKey: KEY })

    const onDisk = JSON.parse(await readFile(settings.filePath, "utf8"))
    expect(onDisk).toMatchObject({ planeBaseUrl: "https://plane.example.com", planeWorkspace: "acme", planeApiKey: KEY })

    const reread = new AppSettingsManager(settings.filePath)
    await reread.initialize()
    expect(reread.getPlaneConfig()).toEqual({ baseUrl: "https://plane.example.com", workspace: "acme", apiKey: KEY })
    settings.dispose()
    reread.dispose()
  })

  test("no snapshot ever carries the key: only that one is saved", async () => {
    const settings = await manager()
    const afterWrite = await settings.writePatch({ planeApiKey: KEY })

    for (const snapshot of [afterWrite, settings.getSnapshot(), await readAppSettingsSnapshot(settings.filePath)]) {
      expect(snapshot.planeApiKeySet).toBe(true)
      expect(JSON.stringify(snapshot)).not.toContain(KEY)
      expect(snapshot).not.toHaveProperty("planeApiKey")
    }

    const pushed: string[] = []
    settings.onChange((snapshot) => pushed.push(JSON.stringify(snapshot)))
    await settings.writePatch({ theme: "dark" })
    expect(pushed.join("")).not.toContain(KEY)
    settings.dispose()
  })

  test("an empty key in a patch leaves the saved key alone; clearPlaneApiKey removes it", async () => {
    const settings = await manager({ planeApiKey: KEY })
    expect(settings.getSnapshot().planeApiKeySet).toBe(true)

    await settings.writePatch({ planeApiKey: "", planeWorkspace: "acme" })
    expect(settings.getPlaneConfig().apiKey).toBe(KEY)

    await settings.writePatch({ planeApiKey: "   " })
    expect(settings.getPlaneConfig().apiKey).toBe(KEY)

    const afterClear = await settings.writePatch({ clearPlaneApiKey: true })
    expect(afterClear.planeApiKeySet).toBeUndefined()
    expect(settings.getPlaneConfig().apiKey).toBe("")
    expect(await readFile(settings.filePath, "utf8")).not.toContain(KEY)
    settings.dispose()
  })

  test("saving a different key replaces the old one", async () => {
    const settings = await manager({ planeApiKey: KEY })
    await settings.writePatch({ planeApiKey: "  plane_api_new  " })
    expect(settings.getPlaneConfig().apiKey).toBe("plane_api_new")
    settings.dispose()
  })

  test("an empty address or workspace in a patch goes back to the default, and the default is not written to the file", async () => {
    const settings = await manager({ planeBaseUrl: "https://plane.example.com", planeWorkspace: "acme" })
    await settings.writePatch({ planeBaseUrl: "", planeWorkspace: "" })
    expect(settings.getPlaneConfig()).toMatchObject({ baseUrl: DEFAULT_PLANE_BASE_URL, workspace: DEFAULT_PLANE_WORKSPACE })
    const onDisk = JSON.parse(await readFile(settings.filePath, "utf8"))
    expect(onDisk).not.toHaveProperty("planeBaseUrl")
    expect(onDisk).not.toHaveProperty("planeWorkspace")

    await settings.writePatch({ planeBaseUrl: `${DEFAULT_PLANE_BASE_URL}/`, planeWorkspace: DEFAULT_PLANE_WORKSPACE })
    expect(JSON.parse(await readFile(settings.filePath, "utf8"))).not.toHaveProperty("planeBaseUrl")
    settings.dispose()
  })

  test("a bad address or workspace falls back to the default with a warning", async () => {
    const settings = await manager({ planeBaseUrl: "ftp://plane.example.com", planeWorkspace: "has space/slash", planeApiKey: KEY })
    expect(settings.getPlaneConfig()).toEqual({ baseUrl: DEFAULT_PLANE_BASE_URL, workspace: DEFAULT_PLANE_WORKSPACE, apiKey: KEY })
    expect(settings.getSnapshot().warning).toContain("planeBaseUrl")
    expect(settings.getSnapshot().warning).toContain("planeWorkspace")
    expect(JSON.stringify(settings.getSnapshot())).not.toContain(KEY)
    settings.dispose()
  })

  test("the address keeps its path but loses credentials, query and trailing slashes", async () => {
    const settings = await manager()
    await settings.writePatch({ planeBaseUrl: "  https://user:pw@plane.example.com/team/?x=1#y " })
    expect(settings.getPlaneConfig().baseUrl).toBe("https://plane.example.com/team")
    settings.dispose()
  })
})
