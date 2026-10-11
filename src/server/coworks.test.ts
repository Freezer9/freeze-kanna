import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  buildCoworkRules,
  createCoworkFolder,
  deleteCoworkFolder,
  isCoworkPath,
  slugifyCoworkTitle,
} from "./coworks"

let root: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "kanna-coworks-"))
  outside = await mkdtemp(path.join(tmpdir(), "kanna-outside-"))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe("slugifyCoworkTitle", () => {
  test("lowercases, strips accents and collapses separators", () => {
    expect(slugifyCoworkTitle("  Laporan Bulanan — Q3!  ")).toBe("laporan-bulanan-q3")
    expect(slugifyCoworkTitle("Café Résumé")).toBe("cafe-resume")
  })

  test("falls back when nothing usable is left", () => {
    expect(slugifyCoworkTitle("!!!")).toBe("cowork")
    expect(slugifyCoworkTitle("")).toBe("cowork")
  })

  test("caps the length without a trailing dash", () => {
    const slug = slugifyCoworkTitle(`${"a".repeat(39)} bbbbbbbb`)
    expect(slug.length).toBeLessThanOrEqual(40)
    expect(slug.endsWith("-")).toBe(false)
  })
})

describe("createCoworkFolder", () => {
  test("makes artifacts/, memory/ and both rules files under the root", async () => {
    const { dir, title } = await createCoworkFolder("Weekly report", root)

    expect(title).toBe("Weekly report")
    expect(path.dirname(dir)).toBe(root)
    expect(path.basename(dir)).toMatch(/^weekly-report-[0-9a-f]{8}$/)
    expect((await stat(path.join(dir, "artifacts"))).isDirectory()).toBe(true)
    expect((await stat(path.join(dir, "memory"))).isDirectory()).toBe(true)
    expect(await readFile(path.join(dir, "CLAUDE.md"), "utf8")).toBe(buildCoworkRules())
    expect(await readFile(path.join(dir, "AGENTS.md"), "utf8")).toBe(buildCoworkRules())
  })

  test("gives every cowork its own folder, even with the same title", async () => {
    const first = await createCoworkFolder("Notes", root)
    const second = await createCoworkFolder("Notes", root)
    expect(first.dir).not.toBe(second.dir)
  })

  test("uses a default title when none is given", async () => {
    const { title, dir } = await createCoworkFolder("   ", root)
    expect(title).toBe("Cowork")
    expect(path.basename(dir)).toMatch(/^cowork-[0-9a-f]{8}$/)
  })
})

describe("isCoworkPath", () => {
  test("accepts a folder below the root, not the root and not a missing path", async () => {
    const { dir } = await createCoworkFolder("a", root)
    expect(await isCoworkPath(dir, root)).toBe(true)
    expect(await isCoworkPath(root, root)).toBe(false)
    expect(await isCoworkPath(path.join(root, "missing"), root)).toBe(false)
  })

  test("rejects a sibling folder and a symlink that leaves the root", async () => {
    expect(await isCoworkPath(outside, root)).toBe(false)
    const link = path.join(root, "escape")
    await symlink(outside, link)
    expect(await isCoworkPath(link, root)).toBe(false)
  })
})

describe("deleteCoworkFolder", () => {
  test("removes a cowork folder with its contents", async () => {
    const { dir } = await createCoworkFolder("gone", root)
    await writeFile(path.join(dir, "artifacts", "report.md"), "x")
    await deleteCoworkFolder(dir, root)
    await expect(stat(dir)).rejects.toThrow()
  })

  test("refuses the root, outside folders and symlinks that leave the root", async () => {
    await writeFile(path.join(outside, "keep.txt"), "x")
    const link = path.join(root, "escape")
    await symlink(outside, link)

    await expect(deleteCoworkFolder(root, root)).rejects.toThrow("outside the Coworks root")
    await expect(deleteCoworkFolder(outside, root)).rejects.toThrow("outside the Coworks root")
    await expect(deleteCoworkFolder(link, root)).rejects.toThrow("outside the Coworks root")
    expect((await stat(path.join(outside, "keep.txt"))).isFile()).toBe(true)
  })

  test("refuses a path that does not exist", async () => {
    await mkdir(root, { recursive: true })
    await expect(deleteCoworkFolder(path.join(root, "nope"), root)).rejects.toThrow()
  })
})
