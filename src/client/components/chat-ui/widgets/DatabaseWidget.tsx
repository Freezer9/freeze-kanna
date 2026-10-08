import {
  ChevronLeft,
  ChevronRight,
  Database,
  DatabaseZap,
  Loader2,
  Plus,
  Server,
  X,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { DbConnectionConfig } from "../../../../shared/types"
import type { KannaSocket } from "../../../app/socket"
import { cn } from "../../../lib/utils"
import { useAppSettingsStore } from "../../../stores/appSettingsStore"
import { Button } from "../../ui/button"
import { ContextMenuItem } from "../../ui/context-menu"
import { WidgetList, WidgetRow, WidgetStatic } from "./parts"
import { useWidgetExpanded, WidgetGroup, WidgetPresence, WidgetSection } from "./WidgetCard"

// ─── Types ───────────────────────────────────────────────────────────────────

interface DbConnectionStatus {
  id: string
  status: "connected" | "disconnected" | "error"
  error?: string
}

interface PgSchema { name: string }
interface PgColumn { name: string; type: string; nullable: boolean }
interface PgTable { name: string; columns: PgColumn[] }
interface PgQueryResult { columns: string[]; rows: unknown[][]; rowCount: number }
interface RedisKeyInfo { key: string; type: string; ttl: number }
interface RedisScanResult { cursor: number; keys: RedisKeyInfo[]; done: boolean }
interface RedisValue { type: string; value: unknown; ttl: number }

type DbView =
  | { screen: "list" }
  | { screen: "pg-schemas"; connId: string }
  | { screen: "pg-tables"; connId: string; schema: string }
  | { screen: "pg-data"; connId: string; schema: string; table: string; offset: number }
  | { screen: "redis-keys"; connId: string }
  | { screen: "redis-value"; connId: string; key: string }

const PAGE_SIZE = 50

// ─── Add connection form ──────────────────────────────────────────────────────

function AddConnectionForm({
  onSave,
  onCancel,
  isSaving,
}: {
  onSave: (config: Omit<DbConnectionConfig, "id">) => void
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

  const inputCls = "h-7 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring disabled:opacity-50"

  return (
    <form onSubmit={handleSubmit} className="mx-1.5 mb-1.5 space-y-1.5 rounded-lg border border-border bg-muted/40 p-2.5">
      <div className="flex gap-1">
        {(["postgres", "redis"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => handleTypeChange(t)}
            className={cn(
              "rounded px-2 py-0.5 text-xs font-medium transition-colors",
              type === t
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t === "postgres" ? "PostgreSQL" : "Redis"}
          </button>
        ))}
      </div>
      <input className={inputCls} placeholder="Connection name" value={name} onChange={(e) => setName(e.target.value)} disabled={isSaving} />
      <div className="flex gap-1">
        <input className={cn(inputCls, "flex-1")} placeholder="host" value={host} onChange={(e) => setHost(e.target.value)} disabled={isSaving} />
        <input className={cn(inputCls, "w-16")} placeholder="port" value={port} onChange={(e) => setPort(e.target.value)} disabled={isSaving} />
      </div>
      {type === "postgres" && (
        <input className={inputCls} placeholder="database" value={database} onChange={(e) => setDatabase(e.target.value)} disabled={isSaving} />
      )}
      {type === "postgres" && (
        <input className={inputCls} placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} disabled={isSaving} />
      )}
      <input className={inputCls} type="password" placeholder="password (optional)" value={password} onChange={(e) => setPassword(e.target.value)} disabled={isSaving} />
      {type === "postgres" && (
        <label className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={ssl} onChange={(e) => setSsl(e.target.checked)} disabled={isSaving} className="size-3" />
          SSL
        </label>
      )}
      <div className="flex gap-1 pt-0.5">
        <Button type="submit" size="sm" disabled={isSaving || !name.trim() || !host.trim()} className="h-6 px-2 text-xs">
          {isSaving ? <Loader2 className="size-3 animate-spin" /> : "Add"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isSaving} className="h-6 px-2 text-xs">
          Cancel
        </Button>
      </div>
    </form>
  )
}

// ─── PostgreSQL data table ────────────────────────────────────────────────────

function PgDataTable({ result, onPrev, onNext, offset, loading }: {
  result: PgQueryResult
  offset: number
  loading: boolean
  onPrev: () => void
  onNext: () => void
}) {
  return (
    <div className="flex flex-col">
      <div className="overflow-x-auto px-1.5">
        <table className="w-full border-collapse text-xs">
          <thead>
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
                  <td key={ci} className="px-2 py-1 font-mono text-xs text-foreground whitespace-nowrap max-w-[200px] truncate" title={String(cell ?? "")}>
                    {cell === null ? <span className="text-muted-foreground italic">null</span> : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={result.columns.length} className="px-2 py-3 text-center text-xs text-muted-foreground">
                  No rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground border-t border-border">
        <span>
          {loading
            ? <Loader2 className="size-3 animate-spin inline" />
            : `${offset + 1}–${offset + result.rows.length} of ${result.rowCount}`
          }
        </span>
        <div className="flex gap-1">
          <button type="button" disabled={offset === 0 || loading} onClick={onPrev} className="disabled:opacity-30 hover:text-foreground">
            <ChevronLeft className="size-3.5" />
          </button>
          <button type="button" disabled={offset + result.rows.length >= result.rowCount || loading} onClick={onNext} className="disabled:opacity-30 hover:text-foreground">
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Redis value viewer ───────────────────────────────────────────────────────

function RedisValueView({ value }: { value: RedisValue }) {
  const ttlLabel = value.ttl === -1 ? "no expiry" : value.ttl === -2 ? "expired" : `TTL ${value.ttl}s`
  return (
    <div className="px-2 py-1.5 space-y-1">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded bg-muted px-1 py-0.5 font-mono">{value.type}</span>
        <span>{ttlLabel}</span>
      </div>
      {value.type === "string" && (
        <pre className="whitespace-pre-wrap break-all rounded border border-border bg-muted/40 p-2 font-mono text-xs text-foreground max-h-60 overflow-y-auto">
          {String(value.value ?? "")}
        </pre>
      )}
      {value.type === "hash" && (
        <table className="w-full border-collapse text-xs">
          <tbody>
            {Object.entries(value.value as Record<string, string>).map(([k, v]) => (
              <tr key={k} className="border-b border-border/50">
                <td className="px-2 py-0.5 font-mono text-muted-foreground whitespace-nowrap">{k}</td>
                <td className="px-2 py-0.5 font-mono text-foreground break-all">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(value.type === "list" || value.type === "set") && (
        <div className="max-h-60 overflow-y-auto rounded border border-border bg-muted/40">
          {(value.value as string[]).map((item, i) => (
            <div key={i} className="border-b border-border/50 px-2 py-0.5 font-mono text-xs text-foreground last:border-0">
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
                <td className="px-2 py-0.5 font-mono text-muted-foreground">{score}</td>
                <td className="px-2 py-0.5 font-mono text-foreground break-all">{member}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const EMPTY_CONFIGS: DbConnectionConfig[] = []

// ─── Main widget ─────────────────────────────────────────────────────────────

export function DatabaseWidget({
  projectId,
  socket,
  active,
}: {
  projectId: string
  socket: KannaSocket
  active: boolean
}) {
  const configs = useAppSettingsStore((s) => s.settings?.dbConnections ?? EMPTY_CONFIGS)
  const [statuses, setStatuses] = useState<Record<string, DbConnectionStatus>>({})
  const [view, setView] = useState<DbView>({ screen: "list" })
  const [adding, setAdding] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pgSchemas, setPgSchemas] = useState<PgSchema[]>([])
  const [pgTables, setPgTables] = useState<PgTable[]>([])
  const [pgData, setPgData] = useState<PgQueryResult | null>(null)
  const [redisKeys, setRedisKeys] = useState<RedisKeyInfo[]>([])
  const [redisPattern, setRedisPattern] = useState("*")
  const [redisCursor, setRedisCursor] = useState(0)
  const [redisDone, setRedisDone] = useState(false)
  const [redisValue, setRedisValue] = useState<RedisValue | null>(null)
  const [isSavingConn, setIsSavingConn] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const patternRef = useRef(redisPattern)
  patternRef.current = redisPattern
  const currentConnIdRef = useRef<string | null>(null)

  const [expanded, setExpanded] = useWidgetExpanded(projectId, "database", configs.length)

  useEffect(() => {
    if (!active || configs.length === 0) return
    socket.command<DbConnectionStatus[]>({ type: "db.listConnections" })
      .then((list) => {
        const map: Record<string, DbConnectionStatus> = {}
        for (const s of list) map[s.id] = s
        setStatuses(map)
      })
      .catch(() => { /* ignore */ })
  }, [active, configs.length, socket])

  async function handleAddConnection(cfg: Omit<DbConnectionConfig, "id">) {
    setIsSavingConn(true)
    setError(null)
    try {
      const id = `${cfg.type}-${Date.now()}`
      const full: DbConnectionConfig = { id, ...cfg }
      const status = await socket.command<DbConnectionStatus>({ type: "db.addConnection", config: full })
      setStatuses((s) => ({ ...s, [id]: status }))
      setAdding(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSavingConn(false)
    }
  }

  async function handleRemoveConnection(id: string) {
    setDeletingId(id)
    try {
      await socket.command({ type: "db.removeConnection", id })
      setStatuses((s) => { const next = { ...s }; delete next[id]; return next })
      const curr = view
      if (curr.screen !== "list" && "connId" in curr && curr.connId === id) {
        setView({ screen: "list" })
      }
    } catch { /* ignore */ }
    finally { setDeletingId(null) }
  }

  async function handleTestConnection(id: string) {
    try {
      const status = await socket.command<DbConnectionStatus>({ type: "db.testConnection", id })
      setStatuses((s) => ({ ...s, [id]: status }))
    } catch { /* ignore */ }
  }

  // ── PG navigation ──────────────────────────────────────────────────────────

  async function openPgConnection(id: string) {
    currentConnIdRef.current = id
    setView({ screen: "pg-schemas", connId: id })
    setLoading(true)
    setError(null)
    try {
      const schemas = await socket.command<PgSchema[]>({ type: "db.pg.listSchemas", id })
      setPgSchemas(schemas)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function openPgSchema(connId: string, schema: string) {
    setView({ screen: "pg-tables", connId, schema })
    setLoading(true)
    setError(null)
    try {
      const tables = await socket.command<PgTable[]>({ type: "db.pg.listTables", id: connId, schema })
      setPgTables(tables)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function openPgTable(connId: string, schema: string, table: string, offset = 0) {
    setView({ screen: "pg-data", connId, schema, table, offset })
    setLoading(true)
    setError(null)
    try {
      const data = await socket.command<PgQueryResult>({
        type: "db.pg.queryTable", id: connId, schema, table, offset, limit: PAGE_SIZE,
      })
      setPgData(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  // ── Redis navigation ───────────────────────────────────────────────────────

  async function openRedisConnection(id: string) {
    currentConnIdRef.current = id
    setRedisPattern("*")
    patternRef.current = "*"
    setRedisCursor(0)
    setRedisKeys([])
    setRedisDone(false)
    setView({ screen: "redis-keys", connId: id })
    setLoading(true)
    setError(null)
    try {
      const result = await socket.command<RedisScanResult>({ type: "db.redis.scan", id, pattern: "*", cursor: 0 })
      setRedisKeys(result.keys)
      setRedisCursor(result.cursor)
      setRedisDone(result.done)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function loadMoreRedisKeys(id: string) {
    if (redisDone || loading) return
    setLoading(true)
    try {
      const result = await socket.command<RedisScanResult>({
        type: "db.redis.scan", id, pattern: patternRef.current, cursor: redisCursor,
      })
      setRedisKeys((k) => [...k, ...result.keys])
      setRedisCursor(result.cursor)
      setRedisDone(result.done)
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }

  async function searchRedisPattern(id: string, pattern: string) {
    setRedisCursor(0)
    setRedisKeys([])
    setRedisDone(false)
    setLoading(true)
    try {
      const result = await socket.command<RedisScanResult>({ type: "db.redis.scan", id, pattern, cursor: 0 })
      setRedisKeys(result.keys)
      setRedisCursor(result.cursor)
      setRedisDone(result.done)
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }

  async function openRedisKey(connId: string, key: string) {
    setView({ screen: "redis-value", connId, key })
    setRedisValue(null)
    setLoading(true)
    try {
      const val = await socket.command<RedisValue>({ type: "db.redis.getKey", id: connId, key })
      setRedisValue(val)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function deleteRedisKey(connId: string, key: string) {
    await socket.command({ type: "db.redis.deleteKey", id: connId, key })
    setRedisKeys((keys) => keys.filter((k) => k.key !== key))
    const curr = view
    if (curr.screen === "redis-value" && curr.key === key) {
      setView({ screen: "redis-keys", connId })
    }
  }

  // ── Back navigation ────────────────────────────────────────────────────────

  function back() {
    const curr = view
    if (curr.screen === "pg-schemas") setView({ screen: "list" })
    else if (curr.screen === "pg-tables") setView({ screen: "pg-schemas", connId: curr.connId })
    else if (curr.screen === "pg-data") setView({ screen: "pg-tables", connId: curr.connId, schema: curr.schema })
    else if (curr.screen === "redis-keys") setView({ screen: "list" })
    else if (curr.screen === "redis-value") setView({ screen: "redis-keys", connId: curr.connId })
  }

  function getConnName(id: string) {
    return configs.find((c) => c.id === id)?.name ?? id
  }

  function getBreadcrumb(): string {
    if (view.screen === "list") return "Databases"
    if (view.screen === "pg-schemas") return getConnName(view.connId)
    if (view.screen === "pg-tables") return view.schema
    if (view.screen === "pg-data") return view.table
    if (view.screen === "redis-keys") return getConnName(view.connId)
    if (view.screen === "redis-value") return view.key
    return "Databases"
  }

  const isDetail = view.screen !== "list"

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <WidgetPresence show>
      <WidgetGroup>
        <WidgetSection
          icon={isDetail ? undefined : <Database />}
          title={
            isDetail ? (
              <button
                type="button"
                onClick={back}
                className="flex items-center gap-1 text-left hover:text-foreground transition-colors text-muted-foreground"
              >
                <ChevronLeft className="size-3.5 shrink-0" />
                <span className="truncate">{getBreadcrumb()}</span>
              </button>
            ) : "Databases"
          }
          count={!isDetail && configs.length > 0 ? configs.length : undefined}
          actions={
            isDetail
              ? loading ? <Loader2 className="size-3.5 animate-spin text-muted-foreground mr-1" /> : undefined
              : (
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setAdding(true)}>
                  <Plus className="size-3" />
                </Button>
              )
          }
          expanded={isDetail ? true : expanded}
          onToggle={isDetail ? undefined : () => setExpanded(!expanded)}
        >
          {error && (
            <div className="mx-1.5 mb-1 flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)}><X className="size-3" /></button>
            </div>
          )}

          {/* ── Add form ── */}
          {adding && view.screen === "list" && (
            <AddConnectionForm
              onSave={handleAddConnection}
              onCancel={() => setAdding(false)}
              isSaving={isSavingConn}
            />
          )}

          {/* ── Connection list ── */}
          {view.screen === "list" && (
            configs.length === 0 && !adding ? (
              <WidgetStatic>
                <p className="px-3 py-2 text-xs text-muted-foreground">No connections. Add one to browse data.</p>
              </WidgetStatic>
            ) : (
              <WidgetList>
                {configs.map((cfg) => {
                  const st = statuses[cfg.id]
                  const statusColor =
                    st?.status === "connected" ? "text-green-500 dark:text-green-400"
                    : st?.status === "error" ? "text-destructive"
                    : "text-muted-foreground"
                  return (
                    <WidgetRow
                      key={cfg.id}
                      icon={
                        deletingId === cfg.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : cfg.type === "postgres" ? (
                          <DatabaseZap className={cn("size-3.5", statusColor)} />
                        ) : (
                          <Server className={cn("size-3.5", statusColor)} />
                        )
                      }
                      title={cfg.name}
                      subtitle={`${cfg.type === "postgres" ? "PostgreSQL" : "Redis"} · ${cfg.host}:${cfg.port}`}
                      meta={st?.status === "error" ? "error" : undefined}
                      onActivate={() => {
                        if (cfg.type === "postgres") void openPgConnection(cfg.id)
                        else void openRedisConnection(cfg.id)
                      }}
                      menu={
                        <>
                          <ContextMenuItem onSelect={() => void handleTestConnection(cfg.id)}>
                            Reconnect
                          </ContextMenuItem>
                          <ContextMenuItem
                            onSelect={() => void handleRemoveConnection(cfg.id)}
                            className="text-destructive focus:text-destructive"
                          >
                            Remove
                          </ContextMenuItem>
                        </>
                      }
                    />
                  )
                })}
              </WidgetList>
            )
          )}

          {/* ── PG schemas ── */}
          {view.screen === "pg-schemas" && (
            loading ? (
              <WidgetStatic>
                <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
              </WidgetStatic>
            ) : pgSchemas.length === 0 ? (
              <WidgetStatic><p className="px-3 py-2 text-xs text-muted-foreground">No schemas found</p></WidgetStatic>
            ) : (
              <WidgetList>
                {pgSchemas.map((s) => (
                  <WidgetRow
                    key={s.name}
                    icon={<Database className="size-3.5" />}
                    title={s.name}
                    meta={<ChevronRight className="size-3.5" />}
                    onActivate={() => void openPgSchema(view.connId, s.name)}
                  />
                ))}
              </WidgetList>
            )
          )}

          {/* ── PG tables ── */}
          {view.screen === "pg-tables" && (
            loading ? (
              <WidgetStatic>
                <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
              </WidgetStatic>
            ) : pgTables.length === 0 ? (
              <WidgetStatic><p className="px-3 py-2 text-xs text-muted-foreground">No tables found</p></WidgetStatic>
            ) : (
              <WidgetList>
                {pgTables.map((t) => {
                  const v = view
                  return (
                    <WidgetRow
                      key={t.name}
                      icon={<Database className="size-3.5" />}
                      title={t.name}
                      subtitle={t.columns.map((c) => c.name).join(", ")}
                      meta={<ChevronRight className="size-3.5" />}
                      onActivate={() => {
                        if (v.screen === "pg-tables") void openPgTable(v.connId, v.schema, t.name)
                      }}
                    />
                  )
                })}
              </WidgetList>
            )
          )}

          {/* ── PG data ── */}
          {view.screen === "pg-data" && (
            pgData ? (
              <PgDataTable
                result={pgData}
                offset={view.offset}
                loading={loading}
                onPrev={() => {
                  const v = view
                  if (v.screen !== "pg-data") return
                  void openPgTable(v.connId, v.schema, v.table, Math.max(0, v.offset - PAGE_SIZE))
                }}
                onNext={() => {
                  const v = view
                  if (v.screen !== "pg-data") return
                  void openPgTable(v.connId, v.schema, v.table, v.offset + PAGE_SIZE)
                }}
              />
            ) : (
              <WidgetStatic>
                <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
              </WidgetStatic>
            )
          )}

          {/* ── Redis keys ── */}
          {view.screen === "redis-keys" && (
            <>
              <div className="px-1.5 pb-1">
                <input
                  className="h-7 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
                  placeholder="pattern (e.g. user:*)"
                  value={redisPattern}
                  onChange={(e) => setRedisPattern(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const v = view
                      if (v.screen === "redis-keys") void searchRedisPattern(v.connId, patternRef.current)
                    }
                  }}
                />
              </div>
              {loading && redisKeys.length === 0 ? (
                <WidgetStatic>
                  <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
                </WidgetStatic>
              ) : redisKeys.length === 0 ? (
                <WidgetStatic><p className="px-3 py-2 text-xs text-muted-foreground">No keys</p></WidgetStatic>
              ) : (
                <WidgetList>
                  {redisKeys.map((k) => {
                    const v = view
                    return (
                      <WidgetRow
                        key={k.key}
                        icon={<span className="text-[10px] font-bold font-mono text-muted-foreground">{k.type[0]?.toUpperCase()}</span>}
                        title={k.key}
                        meta={k.ttl >= 0 ? `${k.ttl}s` : undefined}
                        onActivate={() => {
                          if (v.screen === "redis-keys") void openRedisKey(v.connId, k.key)
                        }}
                        menu={
                          <ContextMenuItem
                            onSelect={() => {
                              if (v.screen === "redis-keys") void deleteRedisKey(v.connId, k.key)
                            }}
                            className="text-destructive focus:text-destructive"
                          >
                            Delete key
                          </ContextMenuItem>
                        }
                      />
                    )
                  })}
                  {!redisDone && (
                    <WidgetRow
                      title={loading ? "" : "Load more"}
                      icon={loading ? <Loader2 className="size-3.5 animate-spin" /> : undefined}
                      muted
                      onActivate={() => {
                        const v = view
                        if (v.screen === "redis-keys") void loadMoreRedisKeys(v.connId)
                      }}
                    />
                  )}
                </WidgetList>
              )}
            </>
          )}

          {/* ── Redis value ── */}
          {view.screen === "redis-value" && (
            loading ? (
              <WidgetStatic>
                <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
              </WidgetStatic>
            ) : redisValue ? (
              <RedisValueView value={redisValue} />
            ) : null
          )}
        </WidgetSection>
      </WidgetGroup>
    </WidgetPresence>
  )
}
