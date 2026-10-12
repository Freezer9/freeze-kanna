import { useCallback, useEffect, useRef, useState } from "react"
import type { ClientCommand } from "../../../shared/protocol"
import type { KannaSocket } from "../socket"

/** How long an answer is shown without asking Plane again when a page is entered. */
export const PLANE_STALE_MS = 30_000

interface CacheEntry {
  data: unknown
  at: number
}

const cache = new Map<string, CacheEntry>()

export function clearPlaneClientCache() {
  cache.clear()
}

export function cacheFreshness(at: number | undefined, now: number): "none" | "fresh" | "stale" {
  if (at === undefined) return "none"
  return now - at < PLANE_STALE_MS ? "fresh" : "stale"
}

/** The clock, re-read every `intervalMs`, so an "updated 12s ago" label keeps up. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface PlaneRequestState<T> {
  data: T | null
  /** An answer is on its way. `data` may still hold the one before it. */
  loading: boolean
  error: string | null
  /** When `data` was fetched. */
  fetchedAt: number | null
  /** Asks Plane again, past the server's own short cache too. */
  refresh: () => void
}

/**
 * One read-only Plane command. `key` names what is asked (and is the cache
 * key); null waits. Entering with a fresh answer cached shows it and asks
 * nothing; a stale one is shown while a new one is fetched. A reply that
 * arrives after the key changed, or after a newer request, is dropped.
 */
export function usePlaneCommand<T>(
  socket: KannaSocket | null | undefined,
  key: string | null,
  build: (force: boolean) => ClientCommand,
): PlaneRequestState<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; loading: boolean; error: string | null; fetchedAt: number | null }>({
    key: null, data: null, loading: false, error: null, fetchedAt: null,
  })
  const latest = useRef(0)
  const buildRef = useRef(build)
  buildRef.current = build

  const run = useCallback((force: boolean) => {
    if (!socket || key === null) return
    const request = ++latest.current
    setState((current) => ({ ...current, key, loading: true, error: null }))
    socket.command<T>(buildRef.current(force))
      .then((data) => {
        if (request !== latest.current) return
        const at = Date.now()
        cache.set(key, { data, at })
        setState({ key, data, loading: false, error: null, fetchedAt: at })
      })
      .catch((error: unknown) => {
        if (request !== latest.current) return
        setState((current) => ({ ...current, key, loading: false, error: describeError(error) }))
      })
  }, [socket, key])

  useEffect(() => {
    if (!socket || key === null) return
    const entry = cache.get(key)
    const freshness = cacheFreshness(entry?.at, Date.now())
    if (entry) setState({ key, data: entry.data as T, loading: false, error: null, fetchedAt: entry.at })
    else setState({ key, data: null, loading: true, error: null, fetchedAt: null })
    if (freshness !== "fresh") run(false)
    return () => {
      latest.current += 1
    }
  }, [socket, key, run])

  // While the key has just changed, `state` still belongs to the old one: show nothing of it.
  const current = state.key === key
  return {
    data: current ? state.data : null,
    loading: key !== null && (!current || state.loading),
    error: current ? state.error : null,
    fetchedAt: current ? state.fetchedAt : null,
    refresh: () => run(true),
  }
}
