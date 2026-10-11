import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { strFromU8, unzipSync } from "fflate"
import type { CoworkArtifactListing } from "./cowork-artifacts"
import { startKannaServer } from "./server"

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempDir(prefix: string) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function put(root: string, relative: string, content = "x") {
  const full = path.join(root, relative)
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, content)
}

async function withCowork(port: number, run: (ctx: { base: string; projectId: string; coworkDir: string; outside: string; plainId: string }) => Promise<void>) {
  const dataDir = await tempDir("kanna-cowork-http-data-")
  const coworkDir = await tempDir("kanna-cowork-http-")
  const plainDir = await tempDir("kanna-cowork-http-plain-")
  const outside = await tempDir("kanna-cowork-http-out-")
  await mkdir(path.join(coworkDir, "artifacts"), { recursive: true })
  const server = await startKannaServer({ dataDir, port, strictPort: true })
  try {
    const cowork = await server.store.openProject(coworkDir, "Cowork", "cowork")
    const plain = await server.store.openProject(plainDir, "Plain")
    await run({ base: `http://localhost:${server.port}`, projectId: cowork.id, coworkDir, outside, plainId: plain.id })
  } finally {
    await server.stop()
  }
}

describe("cowork artifacts over HTTP", () => {
  test("lists one folder level, with folders as single rows and dependency folders hidden", async () => {
    await withCowork(4391, async ({ base, projectId, coworkDir }) => {
      await put(coworkDir, "artifacts/report.md", "hello")
      await put(coworkDir, "artifacts/site/index.html", "<html>")
      await put(coworkDir, "artifacts/site/node_modules/dep/index.js")
      await put(coworkDir, "artifacts/node_modules/leftover.js")

      const top = await (await fetch(`${base}/api/coworks/${projectId}/artifacts`)).json() as CoworkArtifactListing
      expect(top.entries.map((entry) => [entry.kind, entry.name])).toEqual([["folder", "site"], ["file", "report.md"]])
      expect(top.entries[0]).toMatchObject({ fileCount: 1 })
      expect(top.hidden).toEqual(["node_modules"])

      const site = await (await fetch(`${base}/api/coworks/${projectId}/artifacts?dir=site`)).json() as CoworkArtifactListing
      expect(site.dir).toBe("site")
      expect(site.entries.map((entry) => entry.path)).toEqual(["artifacts/site/index.html"])
      expect(site.hidden).toEqual(["node_modules"])
    })
  })

  test("answers 404 for a folder that is missing, hidden, or outside artifacts/", async () => {
    await withCowork(4392, async ({ base, projectId, coworkDir }) => {
      await put(coworkDir, "memory/notes.md")
      await put(coworkDir, "artifacts/node_modules/x.js")
      for (const dir of ["missing", "node_modules", "../memory", "..%2Fmemory"]) {
        expect((await fetch(`${base}/api/coworks/${projectId}/artifacts?dir=${dir}`)).status).toBe(404)
      }
    })
  })

  test("downloads a folder as a zip without dependency or build folders", async () => {
    await withCowork(4393, async ({ base, projectId, coworkDir }) => {
      await put(coworkDir, "artifacts/site/index.html", "<html>")
      await put(coworkDir, "artifacts/site/dist/bundle.js", "built")
      await put(coworkDir, "artifacts/site/node_modules/dep/index.js", "dep")

      const response = await fetch(`${base}/api/coworks/${projectId}/artifacts.zip?dir=site`)

      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toBe("application/zip")
      expect(response.headers.get("content-disposition")).toContain('filename="site.zip"')
      const files = unzipSync(new Uint8Array(await response.arrayBuffer()))
      expect(Object.keys(files)).toEqual(["site/index.html"])
      expect(strFromU8(files["site/index.html"]!)).toBe("<html>")
    })
  })

  test("zips the whole artifacts/ folder when no folder is named, and refuses a bad one", async () => {
    await withCowork(4394, async ({ base, projectId, coworkDir }) => {
      await put(coworkDir, "artifacts/report.md", "hello")

      const whole = await fetch(`${base}/api/coworks/${projectId}/artifacts.zip`)
      expect(whole.headers.get("content-disposition")).toContain('filename="artifacts.zip"')
      expect(Object.keys(unzipSync(new Uint8Array(await whole.arrayBuffer())))).toEqual(["artifacts/report.md"])

      expect((await fetch(`${base}/api/coworks/${projectId}/artifacts.zip?dir=..%2Fmemory`)).status).toBe(404)
    })
  })

  test("only serves coworks, and only reads", async () => {
    await withCowork(4395, async ({ base, projectId, plainId }) => {
      expect((await fetch(`${base}/api/coworks/${plainId}/artifacts`)).status).toBe(404)
      expect((await fetch(`${base}/api/coworks/${plainId}/artifacts.zip`)).status).toBe(404)
      expect((await fetch(`${base}/api/coworks/nope/artifacts`)).status).toBe(404)
      expect((await fetch(`${base}/api/coworks/${projectId}/artifacts`, { method: "POST" })).status).toBe(405)
    })
  })

  test("the file viewer reads a cowork file but not one a symlink leads outside the folder", async () => {
    await withCowork(4396, async ({ base, projectId, coworkDir, outside }) => {
      await put(coworkDir, "artifacts/report.md", "hello")
      await writeFile(path.join(outside, "secret.txt"), "secret")
      await symlink(path.join(outside, "secret.txt"), path.join(coworkDir, "artifacts", "leak.txt"))

      const content = (file: string) => fetch(`${base}/api/projects/${projectId}/files/${encodeURIComponent(file)}/content`)
      const ok = await content("artifacts/report.md")
      expect(ok.status).toBe(200)
      expect(await ok.text()).toBe("hello")

      const leak = await content("artifacts/leak.txt")
      expect(leak.status).toBe(400)
      expect(await leak.text()).not.toContain("secret")
    })
  })
})
