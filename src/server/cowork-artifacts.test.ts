import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { unzipSync, strFromU8 } from "fflate"
import { CoworkZipTooLargeError, listCoworkArtifacts, zipCoworkArtifacts } from "./cowork-artifacts"

let dir: string
let outside: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "kanna-artifacts-"))
  outside = await mkdtemp(path.join(tmpdir(), "kanna-artifacts-out-"))
  await mkdir(path.join(dir, "artifacts"), { recursive: true })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

async function put(relative: string, content = "x", mtimeSeconds?: number) {
  const full = path.join(dir, relative)
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, content)
  if (mtimeSeconds !== undefined) await utimes(full, mtimeSeconds, mtimeSeconds)
}

describe("listCoworkArtifacts", () => {
  test("shows a folder as one row with its file count and size instead of every file in it", async () => {
    await put("artifacts/site/index.html", "<html>", 1_000)
    await put("artifacts/site/css/app.css", "body{}", 3_000)
    await put("artifacts/report.md", "hello", 2_000)

    const listing = await listCoworkArtifacts(dir)

    expect(listing?.dir).toBe("")
    expect(listing?.entries.map((entry) => [entry.kind, entry.path])).toEqual([
      ["folder", "artifacts/site"],
      ["file", "artifacts/report.md"],
    ])
    expect(listing?.entries[0]).toMatchObject({ name: "site", fileCount: 2, size: 12, modifiedAt: 3_000_000 })
    expect(listing?.entries[1]).toMatchObject({ name: "report.md", size: 5, modifiedAt: 2_000_000 })
  })

  test("lists one folder level at a time, newest file first", async () => {
    await put("artifacts/site/old.md", "old", 1_000)
    await put("artifacts/site/new.md", "newer", 2_000)
    await put("artifacts/site/img/logo.png", "png")

    const listing = await listCoworkArtifacts(dir, "site")

    expect(listing?.dir).toBe("site")
    expect(listing?.entries.map((entry) => entry.path)).toEqual([
      "artifacts/site/img",
      "artifacts/site/new.md",
      "artifacts/site/old.md",
    ])
  })

  test("hides dependency and build folders, and says which were hidden", async () => {
    await put("artifacts/app/src/main.ts")
    await put("artifacts/app/node_modules/left-pad/index.js", "x".repeat(50))
    await put("artifacts/app/dist/bundle.js")
    await put("artifacts/node_modules/leftover/index.js")
    await put("artifacts/keep.txt")

    const top = await listCoworkArtifacts(dir)
    expect(top?.entries.map((entry) => entry.name)).toEqual(["app", "keep.txt"])
    expect(top?.hidden).toEqual(["node_modules"])
    // The folder's own count leaves them out too.
    expect(top?.entries[0]).toMatchObject({ name: "app", fileCount: 1, size: 1 })

    const app = await listCoworkArtifacts(dir, "app")
    expect(app?.entries.map((entry) => entry.name)).toEqual(["src"])
    expect(app?.hidden.sort()).toEqual(["dist", "node_modules"])
  })

  test("does not open a hidden folder, a dot-folder or anything outside artifacts/", async () => {
    await put("artifacts/node_modules/x.js")
    await put("artifacts/.cache/y.json")
    await put("memory/notes.md")
    await writeFile(path.join(outside, "secret.txt"), "secret")

    for (const bad of ["node_modules", ".cache", "../memory", "..", "a/../../memory", "/etc", "..\\memory", outside]) {
      expect(await listCoworkArtifacts(dir, bad)).toBeNull()
    }
    expect(await listCoworkArtifacts(dir, "missing")).toBeNull()
  })

  test("does not list memory/, the rules files or dotfiles", async () => {
    await put("memory/notes.md")
    await put("CLAUDE.md")
    await put("artifacts/.hidden")
    await put("artifacts/.cache/data.json")
    await put("artifacts/report.md")

    const listing = await listCoworkArtifacts(dir)
    expect(listing?.entries.map((entry) => entry.path)).toEqual(["artifacts/report.md"])
  })

  test("skips every symlink, so nothing outside artifacts/ is shown and a loop cannot spin", async () => {
    await writeFile(path.join(outside, "secret.txt"), "secret")
    await symlink(path.join(outside, "secret.txt"), path.join(dir, "artifacts", "leak.txt"))
    await symlink(outside, path.join(dir, "artifacts", "leakdir"))
    await put("artifacts/real/inner.txt")
    await symlink(path.join(dir, "artifacts"), path.join(dir, "artifacts", "real", "loop"))

    const top = await listCoworkArtifacts(dir)
    expect(top?.entries.map((entry) => entry.name)).toEqual(["real"])
    expect(top?.entries[0]).toMatchObject({ fileCount: 1 })
    expect(await listCoworkArtifacts(dir, "leakdir")).toBeNull()
  })

  test("returns nothing when artifacts/ is missing or leads outside the cowork folder", async () => {
    await rm(path.join(dir, "artifacts"), { recursive: true })
    expect(await listCoworkArtifacts(dir)).toEqual({ dir: "", entries: [], hidden: [], truncated: false })
    expect(await listCoworkArtifacts(dir, "sub")).toBeNull()

    await symlink(outside, path.join(dir, "artifacts"))
    expect(await listCoworkArtifacts(dir)).toEqual({ dir: "", entries: [], hidden: [], truncated: false })
  })

  test("caps the entries at a level and a folder's counted files", async () => {
    await put("artifacts/1.txt")
    await put("artifacts/2.txt")
    await put("artifacts/3.txt")
    const capped = await listCoworkArtifacts(dir, "", { maxEntries: 2 })
    expect(capped?.entries).toHaveLength(2)
    expect(capped?.truncated).toBe(true)

    await put("artifacts/big/a.txt")
    await put("artifacts/big/b.txt")
    await put("artifacts/big/c.txt")
    const folder = (await listCoworkArtifacts(dir, "", { summaryMaxFiles: 2 }))?.entries.find((entry) => entry.name === "big")
    expect(folder).toMatchObject({ fileCount: 2, more: true })
  })
})

describe("zipCoworkArtifacts", () => {
  test("zips a folder under its own name, without dependency or build folders, dotfiles or symlinks", async () => {
    await put("artifacts/site/index.html", "<html>")
    await put("artifacts/site/css/app.css", "body{}")
    await put("artifacts/site/node_modules/x/index.js", "dep")
    await put("artifacts/site/dist/bundle.js", "built")
    await put("artifacts/site/.env", "SECRET=1")
    await writeFile(path.join(outside, "secret.txt"), "secret")
    await symlink(path.join(outside, "secret.txt"), path.join(dir, "artifacts", "site", "leak.txt"))

    const zip = await zipCoworkArtifacts(dir, "site")

    expect(zip?.filename).toBe("site.zip")
    expect(zip?.fileCount).toBe(2)
    const files = unzipSync(zip!.data)
    expect(Object.keys(files).sort()).toEqual(["site/css/app.css", "site/index.html"])
    expect(strFromU8(files["site/index.html"]!)).toBe("<html>")
  })

  test("zips the whole artifacts/ folder when no folder is named", async () => {
    await put("artifacts/report.md", "hello")
    await put("artifacts/site/index.html", "<html>")

    const zip = await zipCoworkArtifacts(dir)

    expect(zip?.filename).toBe("artifacts.zip")
    expect(Object.keys(unzipSync(zip!.data)).sort()).toEqual(["artifacts/report.md", "artifacts/site/index.html"])
  })

  test("refuses a folder that is too big, and paths it may not open", async () => {
    await put("artifacts/big/a.txt", "12345")
    await put("artifacts/big/b.txt", "12345")

    await expect(zipCoworkArtifacts(dir, "big", { maxFiles: 1 })).rejects.toBeInstanceOf(CoworkZipTooLargeError)
    await expect(zipCoworkArtifacts(dir, "big", { maxBytes: 9 })).rejects.toBeInstanceOf(CoworkZipTooLargeError)
    expect(await zipCoworkArtifacts(dir, "../memory")).toBeNull()
    expect(await zipCoworkArtifacts(dir, "node_modules")).toBeNull()
    expect(await zipCoworkArtifacts(dir, "missing")).toBeNull()
  })
})
