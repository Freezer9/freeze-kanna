import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, unlink, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { storeLocalAttachment } from "./kanna-display-tools"
import { refreshSourcedAttachment } from "./transcript-media"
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

/** A later modification time than the file had, whatever the filesystem's timestamp resolution. */
async function touch(file: string, secondsAhead: number) {
  const when = new Date(Date.now() + secondsAhead * 1000)
  await utimes(file, when, when)
}

describe("an attachment shown from a file follows the file", () => {
  test("edited: the new content is stored; deleted: it is gone; and the version moves with the file", async () => {
    const dataDir = await tempDir("kanna-attach-data-")
    const work = await tempDir("kanna-attach-work-")
    const source = path.join(work, "report.txt")
    await writeFile(source, "first version")
    const { destination, attachment } = await storeLocalAttachment(source, { chatId: "chat-1", dataDir })
    const name = decodeURIComponent(attachment.url.split("/").pop()!)

    const first = await refreshSourcedAttachment(dataDir, "chat-1", name, destination)
    expect(first.status).toBe("current")
    expect(await Bun.file(destination).text()).toBe("first version")

    await writeFile(source, "second, longer version")
    const edited = await refreshSourcedAttachment(dataDir, "chat-1", name, destination)
    expect(edited.status).toBe("current")
    expect(edited).not.toEqual(first)
    expect(await Bun.file(destination).text()).toBe("second, longer version")

    // Nothing changed: the same version, and no copying.
    expect(await refreshSourcedAttachment(dataDir, "chat-1", name, destination)).toEqual(edited)

    await unlink(source)
    expect((await refreshSourcedAttachment(dataDir, "chat-1", name, destination)).status).toBe("deleted")
  })

  test("a same-size edit is seen by its modification time", async () => {
    const dataDir = await tempDir("kanna-attach-data-")
    const work = await tempDir("kanna-attach-work-")
    const source = path.join(work, "a.txt")
    await writeFile(source, "aaaa")
    const { destination, attachment } = await storeLocalAttachment(source, { chatId: "chat-1", dataDir })
    const name = decodeURIComponent(attachment.url.split("/").pop()!)

    await writeFile(source, "bbbb")
    await touch(source, 30)
    await refreshSourcedAttachment(dataDir, "chat-1", name, destination)
    expect(await Bun.file(destination).text()).toBe("bbbb")
  })

  test("a file that is not tracked is left as it was", async () => {
    const dataDir = await tempDir("kanna-attach-data-")
    expect(await refreshSourcedAttachment(dataDir, "chat-1", "image-0.png", path.join(dataDir, "image-0.png"))).toEqual({ status: "untracked" })
  })

  test("over HTTP: the edit is served, a repeat request is a 304, and a deleted file is a 410", async () => {
    const dataDir = await tempDir("kanna-attach-http-data-")
    const work = await tempDir("kanna-attach-http-work-")
    const source = path.join(work, "notes.txt")
    await writeFile(source, "one")
    const server = await startKannaServer({ dataDir, port: 4421, strictPort: true })
    try {
      const project = await server.store.openProject(work, "Work")
      const chat = await server.store.createChat(project.id)
      const { attachment } = await storeLocalAttachment(source, { chatId: chat.id, dataDir })
      const url = `http://localhost:${server.port}${attachment.url}`

      const first = await fetch(url)
      expect(first.status).toBe(200)
      expect(await first.text()).toBe("one")
      expect(first.headers.get("Cache-Control")).toBe("private, no-cache")
      const etag = first.headers.get("ETag")!
      expect(etag).toBeTruthy()

      expect((await fetch(url, { headers: { "If-None-Match": etag } })).status).toBe(304)

      await writeFile(source, "two, edited")
      const edited = await fetch(url, { headers: { "If-None-Match": etag } })
      expect(edited.status).toBe(200)
      expect(await edited.text()).toBe("two, edited")
      expect(edited.headers.get("ETag")).not.toBe(etag)

      await unlink(source)
      const gone = await fetch(url)
      expect(gone.status).toBe(410)
      expect(await gone.json()).toEqual({ error: "The file was deleted" })
    } finally {
      await server.stop()
    }
  })

  test("over HTTP: media that is not an attachment is still served and cached as before", async () => {
    const dataDir = await tempDir("kanna-attach-http-data-")
    const work = await tempDir("kanna-attach-http-work-")
    const server = await startKannaServer({ dataDir, port: 4422, strictPort: true })
    try {
      const project = await server.store.openProject(work, "Work")
      const chat = await server.store.createChat(project.id)
      const { mkdir } = await import("node:fs/promises")
      const mediaDir = path.join(dataDir, "media", chat.id)
      await mkdir(mediaDir, { recursive: true })
      await writeFile(path.join(mediaDir, "entry-0.png"), Buffer.from("89504e470d0a1a0a", "hex"))
      const response = await fetch(`http://localhost:${server.port}/api/chats/${chat.id}/media/entry-0.png`)
      expect(response.status).toBe(200)
      expect(response.headers.get("Cache-Control")).toContain("immutable")
    } finally {
      await server.stop()
    }
  })
})
