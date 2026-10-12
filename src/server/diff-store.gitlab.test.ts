import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { DiffStore } from "./diff-store"

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function run(command: string[], cwd: string) {
  const process = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ])
  if (exitCode !== 0) throw new Error(stderr || stdout || `Command failed: ${command.join(" ")}`)
  return stdout
}

async function createRepoWithOrigin(origin: string) {
  const root = await mkdtemp(path.join(tmpdir(), "kanna-forge-"))
  tempDirs.push(root)
  await run(["git", "init", "-b", "main"], root)
  await run(["git", "config", "user.email", "kanna@example.com"], root)
  await run(["git", "config", "user.name", "Kanna"], root)
  await writeFile(path.join(root, "app.txt"), "base\n", "utf8")
  await run(["git", "add", "."], root)
  await run(["git", "commit", "-m", "Initial commit"], root)
  await run(["git", "remote", "add", "origin", origin], root)
  return root
}

/** Every network or `gh` call the store makes while `body` runs. */
async function recordGitHubCalls(body: () => Promise<void>) {
  const requested: string[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = Object.assign(async (input: string | URL | Request) => {
    requested.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } })
  }, { preconnect: originalFetch.preconnect }) as typeof fetch
  const spawned = spyOn(Bun, "spawn")
  try {
    await body()
    const ghCalls = spawned.mock.calls.filter(([command]) => Array.isArray(command) && /(^|\/)gh$/u.test(String(command[0])))
    return { requested, ghCalls: ghCalls.length }
  } finally {
    globalThis.fetch = originalFetch
    spawned.mockRestore()
  }
}

describe("a GitLab origin", () => {
  test("links its commits on GitLab and does no GitHub work", async () => {
    const repoRoot = await createRepoWithOrigin("git@gitlab.com:diditkaspin/tools/antrean-kaspin.git")
    const sha = (await run(["git", "rev-parse", "HEAD"], repoRoot)).trim()
    const store = new DiffStore(repoRoot)
    await store.initialize()

    const calls = await recordGitHubCalls(async () => {
      await store.refreshSnapshot("project-1", repoRoot)
      await store.listBranches({ projectPath: repoRoot })
    })

    const snapshot = store.getProjectSnapshot("project-1")
    expect(snapshot.hasOriginRemote).toBe(true)
    expect(snapshot.originRepoSlug).toBeUndefined()
    expect(snapshot.branchPullRequest).toBeUndefined()
    expect(snapshot.branchHistory?.entries[0]).toMatchObject({
      summary: "Initial commit",
      commitUrl: `https://gitlab.com/diditkaspin/tools/antrean-kaspin/-/commit/${sha}`,
    })
    expect(snapshot.branchHistory?.entries[0]?.checks).toBeUndefined()
    expect(calls.requested).toEqual([])
    expect(calls.ghCalls).toBe(0)
  })

  test("a self-hosted gitlab.* host gets the same treatment", async () => {
    const repoRoot = await createRepoWithOrigin("https://oauth2:glpat-secret@gitlab.example.co.id/acme/repo.git")
    const sha = (await run(["git", "rev-parse", "HEAD"], repoRoot)).trim()
    const store = new DiffStore(repoRoot)
    await store.initialize()

    await store.refreshSnapshot("project-1", repoRoot)

    expect(store.getProjectSnapshot("project-1").branchHistory?.entries[0]?.commitUrl)
      .toBe(`https://gitlab.example.co.id/acme/repo/-/commit/${sha}`)
  })

  test("an unknown host has no commit link and still does no GitHub work", async () => {
    const repoRoot = await createRepoWithOrigin("https://git.internal/acme/repo.git")
    const store = new DiffStore(repoRoot)
    await store.initialize()

    const calls = await recordGitHubCalls(async () => {
      await store.refreshSnapshot("project-1", repoRoot)
    })

    expect(store.getProjectSnapshot("project-1").branchHistory?.entries[0]?.commitUrl).toBeUndefined()
    expect(calls.requested).toEqual([])
    expect(calls.ghCalls).toBe(0)
  })

  test("a GitHub origin still gets its GitHub commit link", async () => {
    const repoRoot = await createRepoWithOrigin("git@github.com:acme/repo.git")
    const sha = (await run(["git", "rev-parse", "HEAD"], repoRoot)).trim()
    const store = new DiffStore(repoRoot)
    await store.initialize()

    const calls = await recordGitHubCalls(async () => {
      await store.refreshSnapshot("project-1", repoRoot)
      await store.listBranches({ projectPath: repoRoot })
    })

    const snapshot = store.getProjectSnapshot("project-1")
    expect(snapshot.originRepoSlug).toBe("acme/repo")
    expect(snapshot.branchHistory?.entries[0]?.commitUrl).toBe(`https://github.com/acme/repo/commit/${sha}`)
    // The recorder sees GitHub work when there is some, so the empty results above mean something.
    expect(calls.requested.length + calls.ghCalls).toBeGreaterThan(0)
  })
})
