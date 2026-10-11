import { CornerLeftUp, Download, FileText, Folder, FolderOpen } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { formatRelativeTime } from "../../../lib/formatters"
import { openViewer } from "../../../stores/viewerStore"
import { Button } from "../../ui/button"
import { ContextMenuItem } from "../../ui/context-menu"
import {
  artifactDirOf,
  artifactsUrl,
  artifactZipName,
  describeArtifactFolder,
  describeHiddenArtifacts,
  formatArtifactSize,
  parentArtifactDir,
  type CoworkArtifactListing,
} from "./artifacts"
import { WidgetError, WidgetList, WidgetRow } from "./parts"
import { useWidgetExpanded, WidgetCard } from "./WidgetCard"

const POLL_INTERVAL_MS = 5_000

/**
 * What a cowork's agent has saved in its artifacts/ folder, one folder level
 * at a time: a folder is a single row that opens into its contents, and
 * downloads as a .zip, so a big tree is not a long list. Dependency and build
 * folders (node_modules, dist, ...) are left out by the server. A file opens
 * in the viewer. Polls while the column is open, and again whenever the
 * transcript grows (`refreshKey`), since that is when a file is most likely
 * to have been written.
 */
export function ArtifactsWidget({
  projectId,
  active,
  refreshKey,
}: {
  projectId: string
  active: boolean
  refreshKey: number
}) {
  const [dir, setDir] = useState("")
  const [listing, setListing] = useState<CoworkArtifactListing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zipError, setZipError] = useState<string | null>(null)
  const [zipping, setZipping] = useState(false)
  const current = listing?.dir === dir ? listing : null
  const entries = current?.entries ?? []
  const [expanded, setExpanded] = useWidgetExpanded(projectId, "artifacts", entries.length, true)

  useEffect(() => {
    setDir("")
  }, [projectId])

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(artifactsUrl(projectId, dir), { signal: controller.signal })
        // The folder was removed (or the cowork changed): go back to the top.
        if (response.status === 404 && dir) {
          setDir("")
          return
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        setListing(await response.json() as CoworkArtifactListing)
        setError(null)
      } catch (loadError) {
        if (controller.signal.aborted) return
        setError(loadError instanceof Error ? loadError.message : "Failed to load artifacts")
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [active, projectId, dir, refreshKey])

  const openFolder = useCallback((next: string) => {
    setZipError(null)
    setDir(next)
  }, [])

  const downloadZip = useCallback(async (folder: string) => {
    setZipError(null)
    setZipping(true)
    try {
      const response = await fetch(artifactsUrl(projectId, folder, true))
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error ?? `HTTP ${response.status}`)
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = artifactZipName(folder)
      link.click()
      URL.revokeObjectURL(url)
    } catch (downloadError) {
      setZipError(downloadError instanceof Error ? downloadError.message : "Failed to download")
    } finally {
      setZipping(false)
    }
  }, [projectId])

  const hiddenNote = describeHiddenArtifacts(current?.hidden ?? [])

  return (
    <WidgetCard
      icon={<FolderOpen />}
      title="Artifacts"
      count={entries.length}
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      actions={(
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          title={dir ? "Download this folder as .zip" : "Download everything as .zip"}
          aria-label={dir ? "Download this folder as .zip" : "Download everything as .zip"}
          disabled={zipping || entries.length === 0}
          onClick={() => void downloadZip(dir)}
        >
          <Download className="size-3.5" />
        </Button>
      )}
    >
      <WidgetList className="max-h-[40vh] overflow-y-auto">
        {error ? <WidgetError>{error}</WidgetError> : null}
        {zipError ? <WidgetError>{zipError}</WidgetError> : null}
        {dir ? (
          <WidgetRow
            icon={<CornerLeftUp />}
            title=".."
            subtitle={`artifacts/${dir}`}
            onActivate={() => openFolder(parentArtifactDir(dir))}
          />
        ) : null}
        {current && entries.length === 0 && !error ? (
          <WidgetRow
            title={dir ? "This folder is empty" : "No artifacts yet"}
            subtitle={dir ? undefined : "Files the agent saves in artifacts/ show up here"}
            muted
          />
        ) : null}
        {entries.map((entry) => {
          const meta = formatRelativeTime(new Date(entry.modifiedAt).toISOString()) || undefined
          if (entry.kind === "folder") {
            const folderDir = artifactDirOf(entry.path)
            return (
              <WidgetRow
                key={entry.path}
                icon={<Folder />}
                title={entry.name}
                subtitle={describeArtifactFolder(entry)}
                tooltip={entry.path}
                meta={meta}
                onActivate={() => openFolder(folderDir)}
                menu={(
                  <>
                    <ContextMenuItem onSelect={() => openFolder(folderDir)}>Open</ContextMenuItem>
                    <ContextMenuItem disabled={zipping} onSelect={() => void downloadZip(folderDir)}>Download .zip</ContextMenuItem>
                  </>
                )}
              />
            )
          }
          return (
            <WidgetRow
              key={entry.path}
              icon={<FileText />}
              title={entry.name}
              tooltip={entry.path}
              meta={meta}
              subMeta={formatArtifactSize(entry.size)}
              onActivate={() => openViewer({ kind: "file", projectId, path: entry.path })}
            />
          )
        })}
        {hiddenNote ? <WidgetRow title={hiddenNote} muted /> : null}
        {current?.truncated ? <WidgetRow title="More items than can be listed" muted /> : null}
      </WidgetList>
    </WidgetCard>
  )
}
