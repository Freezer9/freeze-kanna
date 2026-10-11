export interface CoworkArtifactEntry {
  kind: "file" | "folder"
  name: string
  /** Relative to the cowork folder, so the viewer opens a file as a project file. */
  path: string
  size: number
  modifiedAt: number
  fileCount?: number
  /** The count and size stop at a cap, so they are a floor. */
  more?: boolean
}

export interface CoworkArtifactListing {
  /** The folder listed, relative to artifacts/ ("" for the top). */
  dir: string
  entries: CoworkArtifactEntry[]
  /** Dependency and build folders the server left out. */
  hidden: string[]
  truncated: boolean
}

const ARTIFACTS_PREFIX = "artifacts/"

export function formatArtifactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** An entry's path as a folder below artifacts/, which is what the listing endpoint takes as `dir`. */
export function artifactDirOf(entryPath: string): string {
  return entryPath.startsWith(ARTIFACTS_PREFIX) ? entryPath.slice(ARTIFACTS_PREFIX.length) : entryPath
}

export function parentArtifactDir(dir: string): string {
  const cut = dir.lastIndexOf("/")
  return cut === -1 ? "" : dir.slice(0, cut)
}

/** The listing (or, with `zip`, the download) for one folder of a cowork's artifacts/. */
export function artifactsUrl(projectId: string, dir: string, zip = false): string {
  const base = `/api/coworks/${encodeURIComponent(projectId)}/artifacts${zip ? ".zip" : ""}`
  return dir ? `${base}?dir=${encodeURIComponent(dir)}` : base
}

/** The file name a folder's zip is saved as: the folder's own name, or "artifacts" for the top. */
export function artifactZipName(dir: string): string {
  return `${dir ? dir.slice(dir.lastIndexOf("/") + 1) : "artifacts"}.zip`
}

/** A folder row's muted line: how much is in it. */
export function describeArtifactFolder(entry: CoworkArtifactEntry): string {
  const count = entry.fileCount ?? 0
  if (count === 0) return "Empty"
  const floor = entry.more ? "+" : ""
  return `${count}${floor} ${count === 1 && !entry.more ? "file" : "files"} · ${formatArtifactSize(entry.size)}${floor}`
}

/** "node_modules, dist hidden", or null when nothing was left out. */
export function describeHiddenArtifacts(hidden: readonly string[]): string | null {
  return hidden.length > 0 ? `${hidden.join(", ")} hidden` : null
}
