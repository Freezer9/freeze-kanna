import { readdir, readFile, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { zipSync } from "fflate"
import { COWORK_ARTIFACTS_DIR, isInsideRoot } from "./coworks"

/** Dependency and build folders: large, regenerable, never the deliverable. Hidden from listings and left out of zips. */
export const COWORK_ARTIFACT_IGNORED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "__pycache__",
  "venv",
  "site-packages",
])

export const COWORK_ARTIFACT_MAX_ENTRIES = 200
export const COWORK_ARTIFACT_SUMMARY_MAX_FILES = 2_000
export const COWORK_ARTIFACT_MAX_DEPTH = 10
export const COWORK_ZIP_MAX_FILES = 5_000
export const COWORK_ZIP_MAX_BYTES = 200 * 1024 * 1024

export interface CoworkArtifactEntry {
  kind: "file" | "folder"
  name: string
  /** Relative to the cowork folder, so the file viewer opens a file as a project file. */
  path: string
  /** A file's size; a folder's is the total of the files in it. */
  size: number
  /** A file's modified time; a folder's is its newest file's. */
  modifiedAt: number
  /** Folders only: how many files are in it. */
  fileCount?: number
  /** Folders only: the count and size stop at a cap, so they are a floor. */
  more?: boolean
}

export interface CoworkArtifactListing {
  /** The folder listed, relative to artifacts/ ("" for the top). */
  dir: string
  /** Folders first, then files; each newest first. */
  entries: CoworkArtifactEntry[]
  /** Dependency and build folders left out at this level. */
  hidden: string[]
  truncated: boolean
}

export class CoworkZipTooLargeError extends Error {
  constructor() {
    super("That folder is too large to download as a zip")
    this.name = "CoworkZipTooLargeError"
  }
}

function isSkipped(name: string) {
  return name.startsWith(".") || COWORK_ARTIFACT_IGNORED_DIRS.has(name)
}

/** `dir` as a clean path below artifacts/ ("" for the top), or null when it climbs out, is absolute, or names a skipped folder. */
function cleanArtifactDir(dir: string): string | null {
  if (dir.includes("\0") || dir.includes("\\")) return null
  const normalized = path.posix.normalize(dir.replace(/^\/+|\/+$/g, "") || ".")
  if (normalized === ".") return ""
  if (normalized.startsWith("..") || path.posix.isAbsolute(normalized)) return null
  return normalized.split("/").some(isSkipped) ? null : normalized
}

/** The artifacts folder's real path when it exists and stays inside the cowork folder. */
async function resolveArtifactsRoot(coworkDir: string): Promise<string | null> {
  const artifactsDir = path.join(coworkDir, COWORK_ARTIFACTS_DIR)
  if (!(await isInsideRoot(artifactsDir, coworkDir))) return null
  return realpath(artifactsDir)
}

interface WalkedFile {
  abs: string
  /** Relative to the folder walked, with `/`. */
  rel: string
  size: number
  modifiedAt: number
}

/**
 * The files below `root`, leaving out dotfiles, dependency and build folders
 * and every symlink (so nothing is read from outside the folder, and a link
 * back up the tree cannot loop). `more` is set when `maxFiles` cut it short.
 */
async function walkFiles(root: string, maxFiles: number): Promise<{ files: WalkedFile[]; more: boolean }> {
  const files: WalkedFile[] = []
  const pending: Array<{ rel: string; depth: number }> = [{ rel: "", depth: 0 }]
  while (pending.length > 0) {
    const { rel: relDir, depth } = pending.pop()!
    let entries
    try {
      entries = await readdir(path.join(root, relDir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (isSkipped(entry.name) || entry.isSymbolicLink()) continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (depth < COWORK_ARTIFACT_MAX_DEPTH) pending.push({ rel, depth: depth + 1 })
        continue
      }
      if (!entry.isFile()) continue
      if (files.length >= maxFiles) return { files, more: true }
      const abs = path.join(root, rel)
      try {
        const info = await stat(abs)
        files.push({ abs, rel, size: info.size, modifiedAt: info.mtimeMs })
      } catch {
        continue
      }
    }
  }
  return { files, more: false }
}

/**
 * What is directly inside one folder of a cowork's artifacts/: files, and
 * folders as a single row each (with their file count and size) rather than
 * every file in them. Null when `dir` is not a folder inside artifacts/.
 */
export async function listCoworkArtifacts(
  coworkDir: string,
  dir = "",
  limits: { maxEntries?: number; summaryMaxFiles?: number } = {},
): Promise<CoworkArtifactListing | null> {
  const cleaned = cleanArtifactDir(dir)
  if (cleaned === null) return null
  const artifactsRoot = await resolveArtifactsRoot(coworkDir).catch(() => null)
  if (!artifactsRoot) return cleaned === "" ? { dir: "", entries: [], hidden: [], truncated: false } : null
  const listed = path.join(artifactsRoot, cleaned)
  if (cleaned !== "" && !(await isInsideRoot(listed, artifactsRoot))) return null

  let dirents
  try {
    dirents = await readdir(listed, { withFileTypes: true })
  } catch {
    return null
  }

  const hidden: string[] = []
  const entries: CoworkArtifactEntry[] = []
  let truncated = false
  for (const dirent of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (dirent.name.startsWith(".") || dirent.isSymbolicLink()) continue
    if (COWORK_ARTIFACT_IGNORED_DIRS.has(dirent.name)) {
      if (dirent.isDirectory()) hidden.push(dirent.name)
      continue
    }
    if (entries.length >= (limits.maxEntries ?? COWORK_ARTIFACT_MAX_ENTRIES)) {
      truncated = true
      break
    }
    const full = path.join(listed, dirent.name)
    const entryPath = path.posix.join(COWORK_ARTIFACTS_DIR, cleaned, dirent.name)
    try {
      if (dirent.isDirectory()) {
        const { files, more } = await walkFiles(full, limits.summaryMaxFiles ?? COWORK_ARTIFACT_SUMMARY_MAX_FILES)
        const info = await stat(full)
        entries.push({
          kind: "folder",
          name: dirent.name,
          path: entryPath,
          size: files.reduce((total, file) => total + file.size, 0),
          modifiedAt: files.length > 0 ? Math.max(...files.map((file) => file.modifiedAt)) : info.mtimeMs,
          fileCount: files.length,
          ...(more ? { more: true } : {}),
        })
      } else if (dirent.isFile()) {
        const info = await stat(full)
        entries.push({ kind: "file", name: dirent.name, path: entryPath, size: info.size, modifiedAt: info.mtimeMs })
      }
    } catch {
      continue
    }
  }

  entries.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "folder" ? -1 : 1) || b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name))
  return { dir: cleaned, entries, hidden, truncated }
}

/**
 * One folder of a cowork's artifacts/ (the top when `dir` is empty) as a zip,
 * under its own folder name. Dependency and build folders, dotfiles and
 * symlinks are left out. Null when `dir` is not a folder inside artifacts/.
 */
export async function zipCoworkArtifacts(
  coworkDir: string,
  dir = "",
  limits: { maxFiles?: number; maxBytes?: number } = {},
): Promise<{ filename: string; data: Uint8Array; fileCount: number } | null> {
  const cleaned = cleanArtifactDir(dir)
  if (cleaned === null) return null
  const artifactsRoot = await resolveArtifactsRoot(coworkDir).catch(() => null)
  if (!artifactsRoot) return null
  const target = path.join(artifactsRoot, cleaned)
  if (cleaned !== "" && !(await isInsideRoot(target, artifactsRoot))) return null

  const folderName = cleaned === "" ? COWORK_ARTIFACTS_DIR : path.posix.basename(cleaned)
  const { files, more } = await walkFiles(target, limits.maxFiles ?? COWORK_ZIP_MAX_FILES)
  if (more || files.reduce((total, file) => total + file.size, 0) > (limits.maxBytes ?? COWORK_ZIP_MAX_BYTES)) {
    throw new CoworkZipTooLargeError()
  }

  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {}
  for (const file of files) {
    entries[`${folderName}/${file.rel}`] = [new Uint8Array(await readFile(file.abs)), { mtime: new Date(file.modifiedAt) }]
  }
  return { filename: `${folderName}.zip`, data: zipSync(entries), fileCount: files.length }
}
