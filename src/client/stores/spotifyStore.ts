import { create } from "zustand"

export interface SpotifyTrackInfo {
  id: string
  name: string
  uri: string
  artists: { name: string; uri?: string }[]
  album: {
    name: string
    uri?: string
    images: { url: string; height?: number; width?: number }[]
  }
  durationMs: number
}

export interface SpotifySearchTrack {
  id: string
  name: string
  uri: string
  durationMs: number
  artists: { name: string }[]
  album: { name: string; images: { url: string }[] }
}

interface SpotifyStore {
  isReady: boolean
  deviceId: string | null
  isPlaying: boolean
  track: SpotifyTrackInfo | null
  progressMs: number
  durationMs: number
  /** Wall-clock time (Date.now()) progressMs was last reported — lets the
   *  lyrics overlay extrapolate a live position between SDK state events. */
  positionUpdatedAt: number
  volume: number
  error: string | null
  /** Upcoming tracks from the last search, played in order as each one ends. */
  queue: SpotifySearchTrack[]
  lyricsOpen: boolean

  setReady: (isReady: boolean, deviceId: string | null) => void
  setPlaybackState: (isPlaying: boolean, track: SpotifyTrackInfo | null, progressMs: number, durationMs: number) => void
  setProgressMs: (progressMs: number) => void
  setVolume: (volume: number) => void
  setError: (error: string | null) => void
  setQueue: (tracks: SpotifySearchTrack[]) => void
  /** Pops and returns the next queued track, or null when empty. */
  shiftQueue: () => SpotifySearchTrack | null
  setLyricsOpen: (open: boolean) => void
  reset: () => void
}

export const useSpotifyStore = create<SpotifyStore>((set, get) => ({
  isReady: false,
  deviceId: null,
  isPlaying: false,
  track: null,
  progressMs: 0,
  durationMs: 0,
  positionUpdatedAt: Date.now(),
  volume: 0.8,
  error: null,
  queue: [],
  lyricsOpen: false,

  setReady: (isReady, deviceId) => set({ isReady, deviceId, error: null }),
  setPlaybackState: (isPlaying, track, progressMs, durationMs) =>
    set({ isPlaying, track, progressMs, durationMs, positionUpdatedAt: Date.now() }),
  setProgressMs: (progressMs) => set({ progressMs, positionUpdatedAt: Date.now() }),
  setVolume: (volume) => set({ volume }),
  setError: (error) => set({ error }),
  setQueue: (tracks) => set({ queue: tracks }),
  shiftQueue: () => {
    const [next, ...rest] = get().queue
    if (!next) return null
    set({ queue: rest })
    return next
  },
  setLyricsOpen: (lyricsOpen) => set({ lyricsOpen }),
  reset: () =>
    set({
      isReady: false,
      deviceId: null,
      isPlaying: false,
      track: null,
      progressMs: 0,
      durationMs: 0,
      positionUpdatedAt: Date.now(),
      error: null,
      queue: [],
    }),
}))
