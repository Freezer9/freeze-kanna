import { useState, useEffect } from "react"
import { ChevronLeft, ChevronRight, Database, Folder, Loader2, Plus, Server, X } from "lucide-react"
import type { DbConnectionConfig } from "../../shared/types"
import type {
  PgDatabase,
  PgSchema,
  PgTable,
  PgQueryResult,
  RedisKeyInfo,
  RedisScanResult,
  RedisValue,
  DbConnectionStatus,
} from "../../server/db-browser"
import { useAppSettingsStore } from "../stores/appSettingsStore"
import { useProviderAuthStore } from "../stores/providerAuthStore"
import { Button } from "../components/ui/button"
import { cn } from "../lib/utils"

const EMPTY: DbConnectionConfig[] = []
const PAGE_SIZE = 50

// ─── View state ───────────────────────────────────────────────────────────────

type BrowserView =
  | { screen: "none" }
  | { screen: "add" }
  | { screen: "pg-databases"; connId: string }
  | { screen: "pg-schemas"; connId: string; database: string }
  | { screen: "pg-tables"; connId: string; database: string; schema: string }
  | { screen: "pg-data"; connId: string; database: string; schema: string; table: string; offset: number }
  | { screen: "redis-keys"; connId: string; prefix: string[] }
  | { screen: "redis-value"; connId: string; key: string }

// ─── Redis tree ───────────────────────────────────────────────────────────────

interface RedisTreeItem {
  segment: string
  isFolder: boolean
  key?: string
  type?: string
  ttl?: number
}

function buildRedisLevel(keys: RedisKeyInfo[], prefix: string[]): RedisTreeItem[] {
  const prefixStr = prefix.length > 0 ? prefix.join(":") + ":" : ""
  const folders = new Set<string>()
  const leaves: RedisTreeItem[] = []

  for (const k of keys) {
    const rest = k.key.slice(prefixStr.length)
    const sep = rest.indexOf(":")
    if (sep === -1) {
      leaves.push({ segment: rest, isFolder: false, key: k.key, type: k.type, ttl: k.ttl })
    } else {
      folders.add(rest.slice(0, sep))
    }
  }

  return [
    ...[...folders].sort().map((s): RedisTreeItem => ({ segment: s, isFolder: true })),
    ...leaves.sort((a, b) => a.segment.localeCompare(b.segment)),
  ]
}

// ─── AddConnectionForm ────────────────────────────────────────────────────────

function AddConnectionForm({
  onSave,
  onCancel,
  isSaving,
}: {
  onSave: (cfg: Omit<DbConnectionConfig, "id">) => void
  onCancel: () => void
  isSaving: boolean
}) {
  const [type, setType] = useState<"postgres" | "redis">("postgres")
  const [name, setName] = useState("")
  const [host, setHost] = useState("localhost")
  const [port, setPort] = useState("5432")
  const [database, setDatabase] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [ssl, setSsl] = useState(false)

  function handleTypeChange(t: "postgres" | "redis") {
    setType(t)
    setPort(t === "postgres" ? "5432" : "6379")
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !host.trim()) return
    onSave({
      name: name.trim(),
      type,
      host: host.trim(),
      port: parseInt(port, 10) || (type === "postgres" ? 5432 : 6379),
      database: database.trim() || undefined,
      username: username.trim() || undefined,
      password: password || undefined,
      ssl,
    })
  }

  const inp = "h-8 w-full rounded-md border border-border bg-background px-2 text-xs font-mono text-foreground outline-none focus:border-ring disabled:opacity-50"

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
        <span className="text-sm font-medium">New connection</span>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0 ml-auto" onClick={onCancel}>
          <X className="size-3.5" />
        </Button>
      </div>
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="flex gap-1 p-0.5 rounded-lg bg-muted w-fit">
          {(["postgres", "redis"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => handleTypeChange(t)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                type === t ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t === "postgres" ? "PostgreSQL" : "Redis"}
            </button>
          ))}
        </div>
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground">Name</label>
          <input className={inp} placeholder="My database" value={name} onChange={(e) => setName(e.target.value)} disabled={isSaving} />
        </div>
        <div className="flex gap-2">
          <div className="flex-1 space-y-1.5">
            <label className="text-xs text-muted-foreground">Host</label>
            <input className={inp} value={host} onChange={(e) => setHost(e.target.value)} disabled={isSaving} />
          </div>
          <div className="w-20 space-y-1.5">
            <label className="text-xs text-muted-foreground">Port</label>
            <input className={inp} value={port} onChange={(e) => setPort(e.target.value)} disabled={isSaving} />
          </div>
        </div>
        {type === "postgres" && (
          <>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Default database</label>
              <input className={inp} placeholder="postgres" value={database} onChange={(e) => setDatabase(e.target.value)} disabled={isSaving} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Username</label>
              <input className={inp} placeholder="postgres" value={username} onChange={(e) => setUsername(e.target.value)} disabled={isSaving} />
            </div>
          </>
        )}
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground">Password</label>
          <input className={inp} type="password" placeholder="optional" value={password} onChange={(e) => setPassword(e.target.value)} disabled={isSaving} />
        </div>
        {type === "postgres" && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={ssl} onChange={(e) => setSsl(e.target.checked)} disabled={isSaving} className="size-3" />
            Use SSL
          </label>
        )}
        <div className="flex gap-2 pt-1">
          <Button type="submit" disabled={isSaving || !name.trim() || !host.trim()} className="h-7 text-xs">
            {isSaving ? <Loader2 className="size-3 animate-spin mr-1" /> : null}
            {isSaving ? "Connecting…" : "Add connection"}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={isSaving} className="h-7 text-xs">
            Cancel
          </Button>
        </div>
      </form>
    </div>
  )
}

// ─── PgDataTable ──────────────────────────────────────────────────────────────

function PgDataTable({
  result,
  offset,
  loading,
  onPrev,
  onNext,
}: {
  result: PgQueryResult
  offset: number
  loading: boolean
  onPrev: () => void
  onNext: () => void
}) {
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="overflow-auto flex-1 min-h-0">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-background z-10">
            <tr>
              {result.columns.map((col) => (
                <th key={col} className="border-b border-border px-2 py-1 text-left font-medium text-muted-foreground whitespace-nowrap">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, ri) => (
              <tr key={ri} className="border-b border-border/50 hover:bg-muted/50">
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className="px-2 py-1 font-mono text-xs text-foreground whitespace-nowrap max-w-[240px] truncate"
                    title={cell === null ? "null" : String(cell)}
                  >
                    {cell === null ? <span className="text-muted-foreground italic">null</span> : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={result.columns.length} className="px-4 py-6 text-center text-xs text-muted-foreground">
                  No rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between px-3 py-1.5 border-t border-border text-xs text-muted-foreground shrink-0">
        <span>
          {loading ? (
            <Loader2 className="size-3 animate-spin inline" />
          ) : (
            `${offset + 1}–${offset + result.rows.length} of ${result.rowCount}`
          )}
        </span>
        <div className="flex gap-1">
          <button type="button" disabled={offset === 0 || loading} onClick={onPrev} className="disabled:opacity-30 hover:text-foreground p-0.5">
            <ChevronLeft className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={offset + result.rows.length >= result.rowCount || loading}
            onClick={onNext}
            className="disabled:opacity-30 hover:text-foreground p-0.5"
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── RedisValueView ───────────────────────────────────────────────────────────

function RedisValueView({ value }: { value: RedisValue }) {
  const ttlLabel = value.ttl === -1 ? "no expiry" : value.ttl === -2 ? "expired" : `TTL ${value.ttl}s`
  return (
    <div className="p-3 space-y-2 overflow-y-auto h-full">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono">{value.type}</span>
        <span>{ttlLabel}</span>
      </div>
      {value.type === "string" && (
        <pre className="whitespace-pre-wrap break-all rounded border border-border bg-muted/40 p-2 font-mono text-xs text-foreground max-h-[60vh] overflow-y-auto">
          {String(value.value ?? "")}
        </pre>
      )}
      {value.type === "hash" && (
        <table className="w-full border-collapse text-xs">
          <tbody>
            {Object.entries(value.value as Record<string, string>).map(([k, v]) => (
              <tr key={k} className="border-b border-border/50">
                <td className="px-2 py-1 font-mono text-muted-foreground whitespace-nowrap w-1/3">{k}</td>
                <td className="px-2 py-1 font-mono text-foreground break-all">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(value.type === "list" || value.type === "set") && (
        <div className="rounded border border-border bg-muted/40 max-h-[60vh] overflow-y-auto">
          {(value.value as string[]).map((item, i) => (
            <div key={i} className="border-b border-border/50 px-2 py-1 font-mono text-xs text-foreground last:border-0">
              {item}
            </div>
          ))}
        </div>
      )}
      {value.type === "zset" && (
        <table className="w-full border-collapse text-xs">
          <tbody>
            {(value.value as Array<{ member: string; score: string }>).map(({ member, score }, i) => (
              <tr key={i} className="border-b border-border/50">
                <td className="px-2 py-1 font-mono text-muted-foreground">{score}</td>
                <td className="px-2 py-1 font-mono text-foreground break-all">{member}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ─── Shared list primitives ───────────────────────────────────────────────────

function LoadingRow() {
  return (
    <div className="flex justify-center py-8">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  )
}

function EmptyRow({ text }: { text: string }) {
  return <div className="px-4 py-6 text-center text-xs text-muted-foreground">{text}</div>
}

function ItemRow({
  icon,
  label,
  subtitle,
  meta,
  onClick,
  onDelete,
  chevron = true,
}: {
  icon: React.ReactNode
  label: string
  subtitle?: string
  meta?: string
  onClick: () => void
  onDelete?: () => void
  chevron?: boolean
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className="group flex items-center gap-2 px-3 py-2 hover:bg-muted/50 cursor-pointer transition-colors"
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs text-foreground">{label}</div>
        {subtitle && <div className="truncate text-[10px] text-muted-foreground">{subtitle}</div>}
      </div>
      {meta && <span className="text-[10px] text-muted-foreground shrink-0">{meta}</span>}
      {onDelete && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onDelete() }}
          className="opacity-0 group-hover:opacity-100 h-5 w-5 flex items-center justify-center rounded hover:bg-destructive/10 hover:text-destructive transition-opacity"
        >
          <X className="size-3" />
        </button>
      )}
      {chevron && <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />}
    </div>
  )
}

function ConnItem({
  cfg,
  status,
  selected,
  deleting,
  onClick,
  onDelete,
}: {
  cfg: DbConnectionConfig
  status?: DbConnectionStatus
  selected: boolean
  deleting: boolean
  onClick: () => void
  onDelete: () => void
}) {
  const dot = deleting
    ? "bg-amber-400 animate-pulse"
    : status?.status === "connected"
      ? "bg-emerald-500"
      : status?.status === "error"
        ? "bg-destructive"
        : "bg-muted-foreground/30"

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className={cn(
        "group flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs cursor-pointer transition-colors",
        selected ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", dot)} />
      <span className="truncate flex-1">{cfg.name}</span>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDelete() }}
        className="opacity-0 group-hover:opacity-100 h-4 w-4 flex items-center justify-center rounded hover:bg-muted-foreground/20 transition-opacity"
        title="Remove"
      >
        <X className="size-2.5" />
      </button>
    </div>
  )
}

// ─── ServicePage ──────────────────────────────────────────────────────────────

export function ServicePage() {
  const configs = useAppSettingsStore((s) => s.settings?.dbConnections ?? EMPTY)
  const socket = useProviderAuthStore((s) => s.socket)

  const [view, setView] = useState<BrowserView>({ screen: "none" })
  const [statuses, setStatuses] = useState<Record<string, DbConnectionStatus>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const [pgDatabases, setPgDatabases] = useState<PgDatabase[]>([])
  const [pgSchemas, setPgSchemas] = useState<PgSchema[]>([])
  const [pgTables, setPgTables] = useState<PgTable[]>([])
  const [pgData, setPgData] = useState<PgQueryResult | null>(null)

  const [redisKeys, setRedisKeys] = useState<RedisKeyInfo[]>([])
  const [redisCursor, setRedisCursor] = useState(0)
  const [redisDone, setRedisDone] = useState(false)
  const [redisValue, setRedisValue] = useState<RedisValue | null>(null)

  useEffect(() => {
    if (!socket || configs.length === 0) return
    socket.command<DbConnectionStatus[]>({ type: "db.listConnections" })
      .then((list) => {
        const map: Record<string, DbConnectionStatus> = {}
        for (const s of list) map[s.id] = s
        setStatuses(map)
      })
      .catch(() => {})
  }, [socket, configs.length])

  // ── Connection management ──────────────────────────────────────────────────

  async function handleAddConnection(cfg: Omit<DbConnectionConfig, "id">) {
    if (!socket) return
    setIsSaving(true)
    setError(null)
    try {
      const id = `${cfg.type}-${Date.now()}`
      const full: DbConnectionConfig = { id, ...cfg }
      const status = await socket.command<DbConnectionStatus>({ type: "db.addConnection", config: full })
      setStatuses((s) => ({ ...s, [id]: status }))
      setView({ screen: "none" })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleRemoveConnection(id: string) {
    if (!socket) return
    setDeletingId(id)
    try {
      await socket.command({ type: "db.removeConnection", id })
      setStatuses((s) => { const n = { ...s }; delete n[id]; return n })
      const v = view
      if (v.screen !== "none" && v.screen !== "add" && "connId" in v && v.connId === id) {
        setView({ screen: "none" })
      }
    } catch { /* ignore */ }
    finally { setDeletingId(null) }
  }

  // ── PG navigation ──────────────────────────────────────────────────────────

  async function openPgConn(id: string) {
    if (!socket) return
    setView({ screen: "pg-databases", connId: id })
    setLoading(true); setError(null)
    try {
      const dbs = await socket.command<PgDatabase[]>({ type: "db.pg.listDatabases", id })
      setPgDatabases(dbs)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  async function openPgDatabase(connId: string, database: string) {
    if (!socket) return
    setView({ screen: "pg-schemas", connId, database })
    setLoading(true); setError(null)
    try {
      const schemas = await socket.command<PgSchema[]>({ type: "db.pg.listSchemas", id: connId, database })
      setPgSchemas(schemas)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  async function openPgSchema(connId: string, database: string, schema: string) {
    if (!socket) return
    setView({ screen: "pg-tables", connId, database, schema })
    setLoading(true); setError(null)
    try {
      const tables = await socket.command<PgTable[]>({ type: "db.pg.listTables", id: connId, schema, database })
      setPgTables(tables)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  async function openPgTable(connId: string, database: string, schema: string, table: string, offset = 0) {
    if (!socket) return
    setView({ screen: "pg-data", connId, database, schema, table, offset })
    setLoading(true); setError(null)
    try {
      const data = await socket.command<PgQueryResult>({
        type: "db.pg.queryTable",
        id: connId,
        schema,
        table,
        offset,
        limit: PAGE_SIZE,
        database,
      })
      setPgData(data)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  // ── Redis navigation ───────────────────────────────────────────────────────

  async function scanRedis(id: string, prefix: string[], cursor = 0, append = false) {
    if (!socket) return
    setLoading(true); setError(null)
    try {
      const pattern = prefix.length > 0 ? `${prefix.join(":")}:*` : "*"
      const result = await socket.command<RedisScanResult>({ type: "db.redis.scan", id, pattern, cursor })
      if (append) {
        setRedisKeys((k) => [...k, ...result.keys])
      } else {
        setRedisKeys(result.keys)
      }
      setRedisCursor(result.cursor)
      setRedisDone(result.done)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  async function openRedisConn(id: string) {
    setRedisKeys([]); setRedisCursor(0); setRedisDone(false)
    setView({ screen: "redis-keys", connId: id, prefix: [] })
    await scanRedis(id, [])
  }

  async function openRedisFolder(connId: string, prefix: string[]) {
    setRedisKeys([]); setRedisCursor(0); setRedisDone(false)
    setView({ screen: "redis-keys", connId, prefix })
    await scanRedis(connId, prefix)
  }

  async function openRedisKey(connId: string, key: string) {
    if (!socket) return
    setView({ screen: "redis-value", connId, key })
    setRedisValue(null)
    setLoading(true); setError(null)
    try {
      const val = await socket.command<RedisValue>({ type: "db.redis.getKey", id: connId, key })
      setRedisValue(val)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setLoading(false) }
  }

  async function deleteRedisKey(connId: string, key: string) {
    if (!socket) return
    try {
      await socket.command({ type: "db.redis.deleteKey", id: connId, key })
      setRedisKeys((ks) => ks.filter((k) => k.key !== key))
      if (view.screen === "redis-value" && view.key === key) {
        const prefix = key.split(":").slice(0, -1)
        setView({ screen: "redis-keys", connId, prefix })
      }
    } catch { /* ignore */ }
  }

  // ── Back ───────────────────────────────────────────────────────────────────

  function back() {
    const v = view
    if (v.screen === "pg-databases") setView({ screen: "none" })
    else if (v.screen === "pg-schemas") void openPgConn(v.connId)
    else if (v.screen === "pg-tables") void openPgDatabase(v.connId, v.database)
    else if (v.screen === "pg-data") void openPgSchema(v.connId, v.database, v.schema)
    else if (v.screen === "redis-keys") {
      if (v.prefix.length > 0) void openRedisFolder(v.connId, v.prefix.slice(0, -1))
      else setView({ screen: "none" })
    } else if (v.screen === "redis-value") {
      const prefix = v.key.split(":").slice(0, -1)
      setView({ screen: "redis-keys", connId: v.connId, prefix })
    }
  }

  // ── Breadcrumb ─────────────────────────────────────────────────────────────

  function connName(id: string) {
    return configs.find((c) => c.id === id)?.name ?? id
  }

  function breadcrumb(): string[] {
    const v = view
    if (v.screen === "none" || v.screen === "add") return []
    if (v.screen === "pg-databases") return [connName(v.connId)]
    if (v.screen === "pg-schemas") return [connName(v.connId), v.database]
    if (v.screen === "pg-tables") return [connName(v.connId), v.database, v.schema]
    if (v.screen === "pg-data") return [connName(v.connId), v.database, v.schema, v.table]
    if (v.screen === "redis-keys") {
      return v.prefix.length > 0 ? [connName(v.connId), v.prefix.join(":")] : [connName(v.connId)]
    }
    if (v.screen === "redis-value") return [connName(v.connId), v.key]
    return []
  }

  // ── Layout ─────────────────────────────────────────────────────────────────

  const pgConfigs = configs.filter((c) => c.type === "postgres")
  const redisConfigs = configs.filter((c) => c.type === "redis")
  const selectedConnId =
    view.screen !== "none" && view.screen !== "add" && "connId" in view ? view.connId : null

  function renderRight() {
    const v = view

    if (v.screen === "none") {
      return (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
          Select a connection
        </div>
      )
    }

    if (v.screen === "add") {
      return (
        <AddConnectionForm
          onSave={(cfg) => void handleAddConnection(cfg)}
          onCancel={() => setView({ screen: "none" })}
          isSaving={isSaving}
        />
      )
    }

    const crumbs = breadcrumb()

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Breadcrumb */}
        <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border shrink-0">
          <button
            type="button"
            onClick={back}
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          <div className="flex items-center gap-1 text-xs min-w-0 flex-1">
            {crumbs.map((part, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <ChevronRight className="size-3 text-muted-foreground shrink-0" />}
                <span className={cn("truncate", i < crumbs.length - 1 ? "text-muted-foreground" : "text-foreground font-medium")}>
                  {part}
                </span>
              </span>
            ))}
          </div>
          {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground shrink-0" />}
        </div>

        {error && (
          <div className="mx-3 mt-2 flex items-center gap-2 rounded border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-xs text-destructive shrink-0">
            <span className="flex-1 break-all">{error}</span>
            <button type="button" onClick={() => setError(null)}><X className="size-3 shrink-0" /></button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border/40">
          {/* PG: databases */}
          {v.screen === "pg-databases" && (loading
            ? <LoadingRow />
            : pgDatabases.length === 0 ? <EmptyRow text="No databases" />
            : pgDatabases.map((db) => (
              <ItemRow
                key={db.name}
                icon={<Database className="size-3.5 text-muted-foreground" />}
                label={db.name}
                onClick={() => void openPgDatabase(v.connId, db.name)}
              />
            ))
          )}

          {/* PG: schemas */}
          {v.screen === "pg-schemas" && (loading
            ? <LoadingRow />
            : pgSchemas.length === 0 ? <EmptyRow text="No schemas" />
            : pgSchemas.map((s) => (
              <ItemRow
                key={s.name}
                icon={<Folder className="size-3.5 text-muted-foreground" />}
                label={s.name}
                onClick={() => void openPgSchema(v.connId, v.database, s.name)}
              />
            ))
          )}

          {/* PG: tables */}
          {v.screen === "pg-tables" && (loading
            ? <LoadingRow />
            : pgTables.length === 0 ? <EmptyRow text="No tables" />
            : pgTables.map((t) => (
              <ItemRow
                key={t.name}
                icon={<Database className="size-3.5 text-muted-foreground" />}
                label={t.name}
                subtitle={t.columns.map((c) => c.name).join(", ")}
                onClick={() => void openPgTable(v.connId, v.database, v.schema, t.name)}
              />
            ))
          )}

          {/* PG: data */}
          {v.screen === "pg-data" && (
            loading && !pgData ? <LoadingRow /> :
            pgData ? (
              <PgDataTable
                result={pgData}
                offset={v.offset}
                loading={loading}
                onPrev={() => void openPgTable(v.connId, v.database, v.schema, v.table, Math.max(0, v.offset - PAGE_SIZE))}
                onNext={() => void openPgTable(v.connId, v.database, v.schema, v.table, v.offset + PAGE_SIZE)}
              />
            ) : null
          )}

          {/* Redis: key tree */}
          {v.screen === "redis-keys" && (() => {
            if (loading && redisKeys.length === 0) return <LoadingRow />
            const items = buildRedisLevel(redisKeys, v.prefix)
            if (items.length === 0) return <EmptyRow text="No keys" />
            return (
              <>
                {items.map((item) => (
                  <ItemRow
                    key={`${item.isFolder ? "f" : "l"}:${item.segment}`}
                    icon={
                      item.isFolder
                        ? <Folder className="size-3.5 text-amber-500" />
                        : <span className="text-[10px] font-bold font-mono text-muted-foreground w-4 text-center">
                            {item.type?.[0]?.toUpperCase()}
                          </span>
                    }
                    label={item.segment}
                    meta={!item.isFolder && item.ttl !== undefined && item.ttl >= 0 ? `${item.ttl}s` : undefined}
                    chevron={item.isFolder}
                    onClick={() => {
                      if (item.isFolder) {
                        void openRedisFolder(v.connId, [...v.prefix, item.segment])
                      } else if (item.key) {
                        void openRedisKey(v.connId, item.key)
                      }
                    }}
                    onDelete={!item.isFolder && item.key ? () => void deleteRedisKey(v.connId, item.key!) : undefined}
                  />
                ))}
                {!redisDone && (
                  <button
                    type="button"
                    onClick={() => void scanRedis(v.connId, v.prefix, redisCursor, true)}
                    disabled={loading}
                    className="w-full px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors"
                  >
                    {loading ? <Loader2 className="size-3 animate-spin inline mr-1" /> : null}
                    Load more
                  </button>
                )}
              </>
            )
          })()}

          {/* Redis: value */}
          {v.screen === "redis-value" && (
            loading ? <LoadingRow /> :
            redisValue ? <RedisValueView value={redisValue} /> : null
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-dvh min-h-0 overflow-hidden">
      <div className="flex items-center px-4 py-3 border-b border-border shrink-0">
        <Server className="h-4 w-4 text-muted-foreground mr-2" />
        <span className="text-sm font-medium">Services</span>
      </div>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: connection list */}
        <div className="flex flex-col w-44 shrink-0 border-r border-border overflow-y-auto">
          {/* PostgreSQL section */}
          <div className="px-2 pt-3 pb-1">
            <div className="flex items-center px-1 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex-1">
                PostgreSQL
              </span>
              <button
                type="button"
                onClick={() => setView({ screen: "add" })}
                className="h-4 w-4 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                title="Add connection"
              >
                <Plus className="size-3" />
              </button>
            </div>
            {pgConfigs.length === 0 && (
              <p className="px-1 py-0.5 text-[11px] text-muted-foreground/60">No connections</p>
            )}
            {pgConfigs.map((cfg) => (
              <ConnItem
                key={cfg.id}
                cfg={cfg}
                status={statuses[cfg.id]}
                selected={selectedConnId === cfg.id}
                deleting={deletingId === cfg.id}
                onClick={() => void openPgConn(cfg.id)}
                onDelete={() => void handleRemoveConnection(cfg.id)}
              />
            ))}
          </div>

          {/* Redis section */}
          <div className="px-2 pt-3 pb-2">
            <div className="flex items-center px-1 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex-1">
                Redis
              </span>
              <button
                type="button"
                onClick={() => setView({ screen: "add" })}
                className="h-4 w-4 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                title="Add connection"
              >
                <Plus className="size-3" />
              </button>
            </div>
            {redisConfigs.length === 0 && (
              <p className="px-1 py-0.5 text-[11px] text-muted-foreground/60">No connections</p>
            )}
            {redisConfigs.map((cfg) => (
              <ConnItem
                key={cfg.id}
                cfg={cfg}
                status={statuses[cfg.id]}
                selected={selectedConnId === cfg.id}
                deleting={deletingId === cfg.id}
                onClick={() => void openRedisConn(cfg.id)}
                onDelete={() => void handleRemoveConnection(cfg.id)}
              />
            ))}
          </div>
        </div>

        {/* Right: DB browser */}
        <div className="flex flex-col flex-1 min-w-0 min-h-0">
          {renderRight()}
        </div>
      </div>
    </div>
  )
}
