import { copyFile, cp, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import type { TranscriptEntry } from "../shared/types"

/**
 * Images in tool results live on disk, not in the transcript.
 *
 * A screenshot read returns 400 to 700 KB of base64. Kept inline it makes
 * every reader of the transcript, including the boot tail scan and the
 * cold-load parse, pay for pixels nothing but an expanded row ever draws. So
 * the bytes go to `<dataDir>/media/<chatId>/<entryId>-<n>.<ext>` and the
 * block keeps a URL the browser loads on its own, only when the row is open.
 *
 * The URL carries the chat id so the client needs no context to render it,
 * and so an export can find the file again from the transcript alone.
 */

const MEDIA_URL_PATTERN = /^\/api\/chats\/([^/]+)\/media\/([^/]+)$/

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
}

export interface TranscriptImageUrlBlock {
  type: "image"
  url: string
  mimeType: string
}

export function getTranscriptMediaDir(dataDir: string, chatId: string) {
  return path.join(dataDir, "media", chatId)
}

export function buildTranscriptMediaUrl(chatId: string, name: string) {
  return `/api/chats/${encodeURIComponent(chatId)}/media/${encodeURIComponent(name)}`
}

/** The chat id and file name a media URL points at, or null for any other URL. */
export function parseTranscriptMediaUrl(url: string): { chatId: string; name: string } | null {
  const match = MEDIA_URL_PATTERN.exec(url)
  if (!match) return null
  const chatId = decodeURIComponent(match[1]!)
  const name = decodeURIComponent(match[2]!)
  if (!isSafeMediaName(name) || chatId.includes("/") || chatId.includes("\\")) return null
  return { chatId, name }
}

export function isSafeMediaName(name: string) {
  return name.length > 0 && !name.includes("/") && !name.includes("\\") && name !== "." && name !== ".."
}

/** Inline base64 image in either shape the adapters produce. */
function readInlineImage(block: unknown): { data: string; mimeType: string } | null {
  if (!block || typeof block !== "object" || (block as { type?: unknown }).type !== "image") return null
  const record = block as Record<string, unknown>
  // Pi and Cursor: { type: "image", data, mimeType }
  if (typeof record.data === "string") {
    return { data: record.data, mimeType: typeof record.mimeType === "string" ? record.mimeType : "image/png" }
  }
  // Claude: { type: "image", source: { type: "base64", data, media_type } }
  const source = record.source as Record<string, unknown> | undefined
  if (source && source.type === "base64" && typeof source.data === "string") {
    return { data: source.data, mimeType: typeof source.media_type === "string" ? source.media_type : "image/png" }
  }
  return null
}

/**
 * Write every inline image in a tool result to disk and return the entry
 * with URL blocks in their place. Returns the same object when there was
 * nothing inline, so callers can test identity to know whether to rewrite.
 *
 * File names are derived from the entry id, so running this twice on the
 * same entry overwrites the same files rather than leaking copies.
 */
export async function externalizeEntryImages(
  entry: TranscriptEntry,
  args: { dataDir: string; chatId: string }
): Promise<TranscriptEntry> {
  if (entry.kind !== "tool_result" || !Array.isArray(entry.content)) return entry
  let dirReady = false
  let changed = false
  const content: unknown[] = []
  for (let index = 0; index < entry.content.length; index += 1) {
    const block = entry.content[index]
    const inline = readInlineImage(block)
    if (!inline) {
      content.push(block)
      continue
    }
    if (!dirReady) {
      await mkdir(getTranscriptMediaDir(args.dataDir, args.chatId), { recursive: true })
      dirReady = true
    }
    const name = `${entry._id}-${index}.${EXTENSION_BY_MIME[inline.mimeType] ?? "bin"}`
    await writeFile(path.join(getTranscriptMediaDir(args.dataDir, args.chatId), name), Buffer.from(inline.data, "base64"))
    content.push({ type: "image", url: buildTranscriptMediaUrl(args.chatId, name), mimeType: inline.mimeType } satisfies TranscriptImageUrlBlock)
    changed = true
  }
  return changed ? { ...entry, content } : entry
}

/**
 * Point a copied entry's media URLs at the fork's own chat id. Used with
 * `copyTranscriptMedia`, so a fork survives its source being deleted.
 */
export function retargetEntryMediaUrls(entry: TranscriptEntry, sourceChatId: string, chatId: string): TranscriptEntry {
  if (entry.kind !== "tool_result" || !Array.isArray(entry.content)) return entry
  let changed = false
  const content = entry.content.map((block) => {
    if (!block || typeof block !== "object") return block
    const url = (block as { url?: unknown }).url
    if (typeof url !== "string") return block
    const parsed = parseTranscriptMediaUrl(url)
    if (!parsed || parsed.chatId !== sourceChatId) return block
    changed = true
    return { ...(block as object), url: buildTranscriptMediaUrl(chatId, parsed.name) }
  })
  return changed ? { ...entry, content } : entry
}

export async function copyTranscriptMedia(dataDir: string, sourceChatId: string, chatId: string) {
  const sourceDir = getTranscriptMediaDir(dataDir, sourceChatId)
  try {
    await cp(sourceDir, getTranscriptMediaDir(dataDir, chatId), { recursive: true })
  } catch (error) {
    // No media dir is the common case: the source chat never read an image.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
}

export async function removeTranscriptMedia(dataDir: string, chatId: string) {
  await rm(getTranscriptMediaDir(dataDir, chatId), { recursive: true, force: true })
  await rm(getAttachmentSourceDir(dataDir, chatId), { recursive: true, force: true })
}

/**
 * Attachments an agent showed from a file (`send_attachments`) are copied into
 * the media directory, and the copy is what the transcript's URL serves. A copy
 * alone goes stale: edit the file, or delete it, and the chat would go on
 * showing what it was when it was sent. So the file the copy was made from is
 * remembered, beside the media rather than in it (the media directory is
 * served by name), and each request checks it: an edited file is copied again,
 * a deleted one is gone.
 *
 * What was recorded of the file when it was copied, to tell whether it has
 * changed since.
 */
export interface AttachmentSource {
  source: string
  mtimeMs: number
  size: number
}

function getAttachmentSourceDir(dataDir: string, chatId: string) {
  return path.join(dataDir, "media-sources", chatId)
}

function getAttachmentSourcePath(dataDir: string, chatId: string, name: string) {
  return path.join(getAttachmentSourceDir(dataDir, chatId), `${name}.json`)
}

export async function writeAttachmentSource(dataDir: string, chatId: string, name: string, record: AttachmentSource) {
  await mkdir(getAttachmentSourceDir(dataDir, chatId), { recursive: true })
  await writeFile(getAttachmentSourcePath(dataDir, chatId, name), JSON.stringify(record))
}

async function readAttachmentSource(dataDir: string, chatId: string, name: string): Promise<AttachmentSource | null> {
  try {
    const parsed = JSON.parse(await readFile(getAttachmentSourcePath(dataDir, chatId, name), "utf8")) as Partial<AttachmentSource>
    if (typeof parsed.source !== "string" || typeof parsed.mtimeMs !== "number" || typeof parsed.size !== "number") return null
    return { source: parsed.source, mtimeMs: parsed.mtimeMs, size: parsed.size }
  } catch {
    return null
  }
}

export type SourcedAttachment =
  /** Not made from a file that is tracked: the stored copy is the attachment, as it always was. */
  | { status: "untracked" }
  /** `etag` names this version of the file. */
  | { status: "current"; etag: string }
  | { status: "deleted" }

/**
 * The state of the file a stored attachment was copied from. An edited file is
 * copied over the stored one first, so the caller serves `filePath` as it is.
 * A source that cannot be read for another reason than being gone (permissions,
 * a disk that is not mounted) leaves the stored copy standing rather than
 * calling the attachment deleted.
 */
export async function refreshSourcedAttachment(dataDir: string, chatId: string, name: string, filePath: string): Promise<SourcedAttachment> {
  const record = await readAttachmentSource(dataDir, chatId, name)
  if (!record) return { status: "untracked" }
  let info
  try {
    info = await stat(record.source)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === "ENOENT" || code === "ENOTDIR" ? { status: "deleted" } : { status: "untracked" }
  }
  if (!info.isFile()) return { status: "deleted" }
  if (info.mtimeMs !== record.mtimeMs || info.size !== record.size) {
    // Copied beside and moved into place, so a reader never sees half a file.
    const staged = `${filePath}.${crypto.randomUUID()}.tmp`
    try {
      await copyFile(record.source, staged)
      await rename(staged, filePath)
    } catch (error) {
      await rm(staged, { force: true })
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "deleted" }
      throw error
    }
    await writeAttachmentSource(dataDir, chatId, name, { source: record.source, mtimeMs: info.mtimeMs, size: info.size })
  }
  return { status: "current", etag: `"${info.mtimeMs}-${info.size}"` }
}
