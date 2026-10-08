import { Client as PgClient } from "pg"
import Redis from "ioredis"
import type { DbConnectionConfig } from "../shared/types"

export interface DbConnectionStatus {
  id: string
  status: "connected" | "disconnected" | "error"
  error?: string
}

export interface PgSchema { name: string }
export interface PgColumn { name: string; type: string; nullable: boolean }
export interface PgTable { name: string; columns: PgColumn[] }
export interface PgQueryResult { columns: string[]; rows: unknown[][]; rowCount: number }
export interface RedisKeyInfo { key: string; type: string; ttl: number }
export interface RedisScanResult { cursor: number; keys: RedisKeyInfo[]; done: boolean }
export interface RedisValue { type: string; value: unknown; ttl: number }

interface ActiveConnection {
  config: DbConnectionConfig
  pgClient?: PgClient
  redisClient?: Redis
  status: "connected" | "disconnected" | "error"
  error?: string
}

const connections = new Map<string, ActiveConnection>()

export function getConnectionStatuses(): DbConnectionStatus[] {
  return [...connections.values()].map((c) => ({
    id: c.config.id,
    status: c.status,
    error: c.error,
  }))
}

async function ensureConnected(id: string): Promise<ActiveConnection> {
  const conn = connections.get(id)
  if (!conn) throw new Error(`Connection ${id} not found`)

  if (conn.status === "connected") return conn

  if (conn.config.type === "postgres") {
    const client = new PgClient({
      host: conn.config.host,
      port: conn.config.port,
      database: conn.config.database,
      user: conn.config.username,
      password: conn.config.password,
      ssl: conn.config.ssl ? { rejectUnauthorized: false } : false,
      connectionTimeoutMillis: 8000,
    })
    client.on("error", () => {
      conn.status = "error"
      conn.pgClient = undefined
    })
    await client.connect()
    conn.pgClient = client
    conn.status = "connected"
    conn.error = undefined
  } else {
    const redis = new Redis({
      host: conn.config.host,
      port: conn.config.port,
      password: conn.config.password || undefined,
      connectTimeout: 8000,
      lazyConnect: true,
    })
    redis.on("error", () => {
      conn.status = "error"
      conn.redisClient = undefined
    })
    await redis.connect()
    conn.redisClient = redis
    conn.status = "connected"
    conn.error = undefined
  }

  return conn
}

export function loadConnections(configs: DbConnectionConfig[]) {
  for (const config of configs) {
    if (!connections.has(config.id)) {
      connections.set(config.id, { config, status: "disconnected" })
    }
  }
  // Connect eagerly in background — failures update status silently
  for (const config of configs) {
    ensureConnected(config.id).catch(() => {
      const c = connections.get(config.id)
      if (c) { c.status = "error"; c.error = "Failed to connect" }
    })
  }
}

export async function addConnection(config: DbConnectionConfig): Promise<DbConnectionStatus> {
  connections.set(config.id, { config, status: "disconnected" })
  try {
    await ensureConnected(config.id)
    return { id: config.id, status: "connected" }
  } catch (err) {
    const conn = connections.get(config.id)!
    conn.status = "error"
    conn.error = err instanceof Error ? err.message : String(err)
    return { id: config.id, status: "error", error: conn.error }
  }
}

export async function removeConnection(id: string): Promise<void> {
  const conn = connections.get(id)
  if (!conn) return
  try {
    await conn.pgClient?.end()
    conn.redisClient?.disconnect()
  } catch { /* ignore */ }
  connections.delete(id)
}

export async function testConnection(id: string): Promise<DbConnectionStatus> {
  const conn = connections.get(id)
  if (!conn) return { id, status: "error", error: "Not found" }
  // Reset so ensureConnected re-connects
  try {
    await conn.pgClient?.end()
    conn.redisClient?.disconnect()
  } catch { /* ignore */ }
  conn.pgClient = undefined
  conn.redisClient = undefined
  conn.status = "disconnected"
  try {
    await ensureConnected(id)
    return { id, status: "connected" }
  } catch (err) {
    conn.status = "error"
    conn.error = err instanceof Error ? err.message : String(err)
    return { id, status: "error", error: conn.error }
  }
}

// ─── PostgreSQL ──────────────────────────────────────────────────────────────

export interface PgDatabase { name: string }

// Returns a pg client connected to a specific database, creating a temp client
// when that database differs from the connection's configured one.
async function clientForDatabase(
  conn: ActiveConnection,
  database: string | undefined,
): Promise<{ client: PgClient; close: () => Promise<void> }> {
  const configDb = conn.config.database ?? "postgres"
  if (!database || database === configDb) {
    return { client: conn.pgClient!, close: async () => {} }
  }
  const temp = new PgClient({
    host: conn.config.host,
    port: conn.config.port,
    database,
    user: conn.config.username,
    password: conn.config.password,
    ssl: conn.config.ssl ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: 8000,
  })
  await temp.connect()
  return { client: temp, close: () => temp.end() }
}

export async function pgListDatabases(id: string): Promise<PgDatabase[]> {
  const conn = await ensureConnected(id)
  const res = await conn.pgClient!.query<{ datname: string }>(
    `SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname`
  )
  return res.rows.map((r) => ({ name: r.datname }))
}

export async function pgListSchemas(id: string, database?: string): Promise<PgSchema[]> {
  const conn = await ensureConnected(id)
  const { client, close } = await clientForDatabase(conn, database)
  try {
    const res = await client.query<{ schema_name: string }>(
      `SELECT schema_name FROM information_schema.schemata
       WHERE schema_name NOT IN ('pg_catalog','information_schema','pg_toast')
         AND schema_name NOT LIKE 'pg_temp_%' AND schema_name NOT LIKE 'pg_toast_temp_%'
       ORDER BY schema_name`
    )
    return res.rows.map((r) => ({ name: r.schema_name }))
  } finally {
    await close()
  }
}

export async function pgListTables(id: string, schema: string, database?: string): Promise<PgTable[]> {
  const conn = await ensureConnected(id)
  const { client, close } = await clientForDatabase(conn, database)
  try {
    const tabRes = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 AND table_type IN ('BASE TABLE','VIEW')
       ORDER BY table_name`,
      [schema]
    )
    const tables: PgTable[] = []
    for (const row of tabRes.rows) {
      const colRes = await client.query<{ column_name: string; data_type: string; is_nullable: string }>(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
        [schema, row.table_name]
      )
      tables.push({
        name: row.table_name,
        columns: colRes.rows.map((c) => ({
          name: c.column_name,
          type: c.data_type,
          nullable: c.is_nullable === "YES",
        })),
      })
    }
    return tables
  } finally {
    await close()
  }
}

export async function pgQueryTable(
  id: string, schema: string, table: string, offset: number, limit: number, database?: string
): Promise<PgQueryResult> {
  const conn = await ensureConnected(id)
  const { client, close } = await clientForDatabase(conn, database)
  try {
    const safeSchema = JSON.stringify(schema)
    const safeTable = JSON.stringify(table)
    const res = await client.query(`SELECT * FROM ${safeSchema}.${safeTable} LIMIT ${limit} OFFSET ${offset}`)
    const columns = res.fields.map((f) => f.name)
    const rows = res.rows.map((row) => columns.map((col) => {
      const v = (row as Record<string, unknown>)[col]
      if (v === null || v === undefined) return null
      if (typeof v === "object") return JSON.stringify(v)
      return v
    }))
    // rowCount for a SELECT is not reliable from pg; count via separate query
    const countRes = await client.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM ${safeSchema}.${safeTable}`
    )
    const rowCount = parseInt(countRes.rows[0]?.count ?? "0", 10)
    return { columns, rows, rowCount }
  } finally {
    await close()
  }
}

export async function pgQuery(id: string, sql: string): Promise<PgQueryResult> {
  const conn = await ensureConnected(id)
  const res = await conn.pgClient!.query(sql)
  const columns = res.fields.map((f) => f.name)
  const rows = res.rows.map((row) => columns.map((col) => {
    const v = (row as Record<string, unknown>)[col]
    // Serialize non-primitive values as JSON strings so they're wire-safe
    if (v === null || v === undefined) return null
    if (typeof v === "object") return JSON.stringify(v)
    return v
  }))
  return { columns, rows, rowCount: res.rowCount ?? rows.length }
}

// ─── Redis ───────────────────────────────────────────────────────────────────

export async function redisScan(
  id: string, pattern: string, cursor: number
): Promise<RedisScanResult> {
  const conn = await ensureConnected(id)
  const redis = conn.redisClient!
  const COUNT = 100
  const [nextCursorStr, keys] = await redis.scan(cursor, "MATCH", pattern || "*", "COUNT", COUNT)
  const nextCursor = parseInt(nextCursorStr, 10)
  const keyInfos: RedisKeyInfo[] = await Promise.all(
    keys.map(async (key) => {
      const [type, ttl] = await Promise.all([redis.type(key), redis.ttl(key)])
      return { key, type, ttl }
    })
  )
  return { cursor: nextCursor, keys: keyInfos, done: nextCursor === 0 }
}

export async function redisGetKey(id: string, key: string): Promise<RedisValue> {
  const conn = await ensureConnected(id)
  const redis = conn.redisClient!
  const [type, ttl] = await Promise.all([redis.type(key), redis.ttl(key)])
  let value: unknown
  switch (type) {
    case "string": value = await redis.get(key); break
    case "hash": value = await redis.hgetall(key); break
    case "list": value = await redis.lrange(key, 0, 199); break
    case "set": value = await redis.smembers(key); break
    case "zset": {
      const raw = await redis.zrange(key, "0", "199", "WITHSCORES")
      const pairs: Array<{ member: string; score: string }> = []
      for (let i = 0; i < raw.length; i += 2) {
        pairs.push({ member: raw[i]!, score: raw[i + 1]! })
      }
      value = pairs
      break
    }
    default: value = null
  }
  return { type, value, ttl }
}

export async function redisDeleteKey(id: string, key: string): Promise<void> {
  const conn = await ensureConnected(id)
  await conn.redisClient!.del(key)
}
