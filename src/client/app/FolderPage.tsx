import { useCallback, useEffect, useState } from "react"
import { ChevronRight, File, Folder, FolderOpen, Home, RefreshCw } from "lucide-react"
import { Button } from "../components/ui/button"
import { cn } from "../lib/utils"

interface FileEntry {
  name: string
  isDir: boolean
  size?: number
}

interface ListResponse {
  path: string
  entries: FileEntry[]
  error?: string
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function FolderPage({ rootPath }: { rootPath: string }) {
  const [currentPath, setCurrentPath] = useState(rootPath)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (path: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/files/list?path=${encodeURIComponent(path)}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as ListResponse
      if (data.error) throw new Error(data.error)
      setEntries(data.entries)
      setCurrentPath(data.path)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load")
      setEntries([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load(rootPath) }, [rootPath, load])

  const navigate = useCallback((entry: FileEntry) => {
    if (!entry.isDir) return
    void load(`${currentPath}/${entry.name}`)
  }, [currentPath, load])

  const navigateUp = useCallback(() => {
    const parent = currentPath.replace(/\/[^/]+$/, "") || "/"
    void load(parent)
  }, [currentPath, load])

  const navigateToRoot = useCallback(() => {
    void load(rootPath)
  }, [rootPath, load])

  // Build breadcrumb segments from currentPath relative to rootPath
  const relParts = currentPath === rootPath
    ? []
    : currentPath.slice(rootPath.length).split("/").filter(Boolean)

  const dirs = entries.filter((e) => e.isDir).sort((a, b) => a.name.localeCompare(b.name))
  const files = entries.filter((e) => !e.isDir).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="flex flex-col h-dvh min-h-0 overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-3 border-b border-border shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={() => void load(currentPath)}
          disabled={loading}
          title="Refresh"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        </Button>
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="text-sm font-medium truncate">Files</span>
        </div>
      </div>

      {/* Breadcrumb */}
      <div className="flex items-center gap-0.5 px-3 py-2 border-b border-border shrink-0 overflow-x-auto">
        <button
          type="button"
          onClick={navigateToRoot}
          className="flex items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
          title={rootPath}
        >
          <Home className="h-3 w-3" />
        </button>
        {relParts.map((part, i) => (
          <span key={i} className="flex items-center gap-0.5 shrink-0">
            <ChevronRight className="h-3 w-3 text-muted-foreground/50" />
            <button
              type="button"
              onClick={() => {
                const target = rootPath + "/" + relParts.slice(0, i + 1).join("/")
                void load(target)
              }}
              className={cn(
                "rounded px-1 py-0.5 text-xs transition-colors",
                i === relParts.length - 1
                  ? "text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              )}
            >
              {part}
            </button>
          </span>
        ))}
      </div>

      {/* Entry list */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && (
          <p className="px-4 py-3 text-xs text-destructive">{error}</p>
        )}

        {!loading && !error && entries.length === 0 && (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">Empty folder</p>
        )}

        {/* Up button */}
        {currentPath !== rootPath && !loading && (
          <button
            type="button"
            onClick={navigateUp}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors border-b border-border/50"
          >
            <Folder className="h-4 w-4 shrink-0 text-amber-500/70" />
            <span className="text-xs font-mono">..</span>
          </button>
        )}

        {/* Directories */}
        {dirs.map((entry) => (
          <button
            key={entry.name}
            type="button"
            onClick={() => navigate(entry)}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted transition-colors group"
          >
            <Folder className="h-4 w-4 shrink-0 text-amber-500 group-hover:text-amber-400" />
            <span className="flex-1 min-w-0 text-left text-xs font-mono truncate">{entry.name}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground" />
          </button>
        ))}

        {/* Files */}
        {files.map((entry) => (
          <div
            key={entry.name}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-muted-foreground"
          >
            <File className="h-4 w-4 shrink-0 opacity-50" />
            <span className="flex-1 min-w-0 text-xs font-mono truncate">{entry.name}</span>
            {entry.size !== undefined && (
              <span className="shrink-0 text-[10px] text-muted-foreground/60">{formatSize(entry.size)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
