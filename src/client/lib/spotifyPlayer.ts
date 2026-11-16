import { useSpotifyStore, type SpotifySearchTrack } from "../stores/spotifyStore"

export type { SpotifySearchTrack }

declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void
    Spotify?: {
      Player: new (options: {
        name: string
        getOAuthToken: (cb: (token: string) => void) => void
        volume?: number
      }) => SpotifyWebPlayer
    }
  }
}

export interface SpotifyWebPlayer {
  connect: () => Promise<boolean>
  disconnect: () => void
  addListener: (event: string, cb: (...args: any[]) => void) => boolean
  removeListener: (event: string, cb?: (...args: any[]) => void) => boolean
  getCurrentState: () => Promise<any>
  setVolume: (volume: number) => Promise<void>
  pause: () => Promise<void>
  resume: () => Promise<void>
  togglePlay: () => Promise<void>
  previousTrack: () => Promise<void>
  nextTrack: () => Promise<void>
  seek: (positionMs: number) => Promise<void>
}

let playerInstance: SpotifyWebPlayer | null = null
let scriptLoading = false
let endTimer: ReturnType<typeof setTimeout> | null = null

function clearEndTimer(): void {
  if (endTimer !== null) {
    clearTimeout(endTimer)
    endTimer = null
  }
}

/** The SDK has no "ended" event and fires player_state_changed too sparsely
 *  to reliably catch the last ~second of a track — so instead of waiting for
 *  an event near the end, schedule a check for exactly when this track is
 *  due to finish, and confirm it actually did (vs. the user having since
 *  paused, seeked, or skipped) before advancing the queue. */
function scheduleEndCheck(remainingMs: number): void {
  clearEndTimer()
  if (remainingMs <= 0) return
  endTimer = setTimeout(() => {
    void (async () => {
      if (!playerInstance) return
      const current = await playerInstance.getCurrentState()
      // Two different "ended" shapes have been observed in the wild: the
      // SDK pausing and resetting to position 0, or just stalling with
      // position frozen at (or past) duration without ever flipping
      // `paused`. Either one, with nothing further queued by Spotify
      // itself, means this track is done.
      const resetToStart = current ? current.paused && current.position < 1500 : false
      const stalledAtEnd = current && current.duration > 0 ? current.position >= current.duration - 1500 : false
      if (!current || resetToStart || stalledAtEnd) {
        void playNextFromQueue()
      }
    })()
  }, remainingMs + 400)
}

async function fetchAccessToken(): Promise<string | null> {
  try {
    const res = await fetch("/api/spotify/token")
    if (!res.ok) return null
    const data = (await res.json()) as { accessToken?: string }
    return data.accessToken ?? null
  } catch {
    return null
  }
}

export function loadSpotifySDK(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve()
  if (window.Spotify) return Promise.resolve()

  if (scriptLoading) {
    return new Promise((resolve) => {
      const interval = setInterval(() => {
        if (window.Spotify) {
          clearInterval(interval)
          resolve()
        }
      }, 100)
    })
  }

  scriptLoading = true
  return new Promise((resolve) => {
    window.onSpotifyWebPlaybackSDKReady = () => {
      resolve()
    }
    const script = document.createElement("script")
    script.src = "https://sdk.scdn.co/spotify-player.js"
    script.async = true
    document.body.appendChild(script)
  })
}

export async function initSpotifyPlayer(): Promise<SpotifyWebPlayer | null> {
  if (playerInstance) return playerInstance

  await loadSpotifySDK()
  if (!window.Spotify) return null

  const player = new window.Spotify.Player({
    name: "Kanna Web Player",
    getOAuthToken: async (cb) => {
      const token = await fetchAccessToken()
      if (token) cb(token)
    },
    volume: useSpotifyStore.getState().volume,
  })

  player.addListener("ready", ({ device_id }: { device_id: string }) => {
    useSpotifyStore.getState().setReady(true, device_id)
  })

  player.addListener("not_ready", () => {
    useSpotifyStore.getState().setReady(false, null)
  })

  player.addListener("player_state_changed", (state: any) => {
    if (!state) {
      clearEndTimer()
      useSpotifyStore.getState().setPlaybackState(false, null, 0, 0)
      return
    }

    const currentTrack = state.track_window?.current_track
    const track = currentTrack
      ? {
          id: currentTrack.id,
          name: currentTrack.name,
          uri: currentTrack.uri,
          artists: currentTrack.artists.map((a: any) => ({ name: a.name, uri: a.uri })),
          album: {
            name: currentTrack.album.name,
            uri: currentTrack.album.uri,
            images: currentTrack.album.images,
          },
          durationMs: currentTrack.duration_ms,
        }
      : null

    if (!state.paused && state.duration > 0) {
      scheduleEndCheck(state.duration - state.position)
    } else {
      clearEndTimer()
    }

    useSpotifyStore
      .getState()
      .setPlaybackState(!state.paused, track, state.position, state.duration)
  })

  player.addListener("initialization_error", ({ message }: { message: string }) => {
    useSpotifyStore.getState().setError(message)
  })
  player.addListener("authentication_error", ({ message }: { message: string }) => {
    useSpotifyStore.getState().setError(message)
  })
  player.addListener("account_error", ({ message }: { message: string }) => {
    useSpotifyStore.getState().setError(message)
  })

  await player.connect()
  playerInstance = player
  return player
}

export async function transferPlaybackHere(): Promise<boolean> {
  const { deviceId } = useSpotifyStore.getState()
  if (!deviceId) return false

  try {
    const res = await fetch("/api/spotify/transfer", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, play: true }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function toggleSpotifyPlay(): Promise<void> {
  if (playerInstance) {
    await playerInstance.togglePlay()
  }
}

export async function nextSpotifyTrack(): Promise<void> {
  if (playerInstance) {
    await playerInstance.nextTrack()
  }
}

export async function prevSpotifyTrack(): Promise<void> {
  if (playerInstance) {
    await playerInstance.previousTrack()
  }
}

export async function seekSpotifyTrack(positionMs: number): Promise<void> {
  if (playerInstance) {
    // Optimistic: reflects the drag immediately rather than waiting for the
    // SDK's own player_state_changed round-trip to confirm it.
    useSpotifyStore.getState().setProgressMs(positionMs)
    await playerInstance.seek(positionMs)
  }
}

export async function setSpotifyVolume(volume: number): Promise<void> {
  if (playerInstance) {
    await playerInstance.setVolume(volume)
    useSpotifyStore.getState().setVolume(volume)
  }
}

export async function searchSpotifyTracks(query: string): Promise<SpotifySearchTrack[]> {
  if (!query.trim()) return []
  try {
    const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(query)}`)
    if (!res.ok) return []
    const data = (await res.json()) as { tracks?: SpotifySearchTrack[] }
    return data.tracks ?? []
  } catch {
    return []
  }
}

export async function playSpotifyTrack(uri: string): Promise<boolean> {
  const { deviceId } = useSpotifyStore.getState()
  if (!deviceId) return false

  try {
    const res = await fetch("/api/spotify/play", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uri, deviceId }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Plays whatever the last search left queued, so a song queued up behind
 *  the one just played keeps the music going. No-op if the queue is empty —
 *  Spotify just stays paused, same as it would with no queue of its own. */
async function playNextFromQueue(): Promise<void> {
  const next = useSpotifyStore.getState().shiftQueue()
  if (next) {
    await playSpotifyTrack(next.uri)
  }
}

export function disconnectSpotifyPlayer(): void {
  clearEndTimer()
  if (playerInstance) {
    playerInstance.disconnect()
    playerInstance = null
  }
  useSpotifyStore.getState().reset()
}

export interface SpotifyLyricsLine {
  timeMs: number
  text: string
}

export interface SpotifyLyricsResult {
  syncedLines: SpotifyLyricsLine[] | null
  plainText: string | null
}

const LRC_TIME_TAG = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g

function parseLRC(lrc: string): SpotifyLyricsLine[] {
  const lines: SpotifyLyricsLine[] = []
  for (const rawLine of lrc.split("\n")) {
    const matches = [...rawLine.matchAll(LRC_TIME_TAG)]
    if (matches.length === 0) continue
    const text = rawLine.replace(LRC_TIME_TAG, "").trim()
    for (const m of matches) {
      const minutes = Number(m[1])
      const seconds = Number(m[2])
      const fraction = m[3].length === 2 ? Number(m[3]) * 10 : Number(m[3])
      lines.push({ timeMs: minutes * 60_000 + seconds * 1000 + fraction, text })
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs)
}

export async function fetchSpotifyLyrics(
  artist: string,
  title: string,
  durationMs: number
): Promise<SpotifyLyricsResult> {
  try {
    const params = new URLSearchParams({
      artist,
      title,
      duration: String(Math.round(durationMs / 1000)),
    })
    const res = await fetch(`/api/spotify/lyrics?${params.toString()}`)
    if (!res.ok) return { syncedLines: null, plainText: null }
    const data = (await res.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null }
    return {
      syncedLines: data.syncedLyrics ? parseLRC(data.syncedLyrics) : null,
      plainText: data.plainLyrics ?? null,
    }
  } catch {
    return { syncedLines: null, plainText: null }
  }
}
