import { Captions, Loader2, Pause, Play, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover"
import { Input } from "../ui/input"
import { useAppSettingsStore } from "../../stores/appSettingsStore"
import { useSpotifyStore } from "../../stores/spotifyStore"
import {
  initSpotifyPlayer,
  nextSpotifyTrack,
  playSpotifyTrack,
  prevSpotifyTrack,
  searchSpotifyTracks,
  seekSpotifyTrack,
  setSpotifyVolume,
  toggleSpotifyPlay,
  transferPlaybackHere,
  type SpotifySearchTrack,
} from "../../lib/spotifyPlayer"
import { cn } from "../../lib/utils"
import "./spotify.css"

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, "0")}`
}

function VolumeIcon({ volume }: { volume: number }) {
  if (volume === 0) return <VolumeX className="h-3.5 w-3.5" />
  if (volume < 0.5) return <Volume1 className="h-3.5 w-3.5" />
  return <Volume2 className="h-3.5 w-3.5" />
}

/** Tiny "now playing" badge over the album art — the only cue besides the
 *  play icon that audio is actually moving, since the art itself is still. */
function EqualizerBadge() {
  return (
    <div className="absolute bottom-0.5 right-0.5 flex h-3.5 w-3.5 items-end justify-center gap-[1.5px] rounded-[3px] bg-black/60 px-[3px] py-[2px] backdrop-blur-sm">
      <span className="spotify-eq-bar w-[2px] bg-white" style={{ animationDelay: "0ms" }} />
      <span className="spotify-eq-bar w-[2px] bg-white" style={{ animationDelay: "160ms" }} />
      <span className="spotify-eq-bar w-[2px] bg-white" style={{ animationDelay: "320ms" }} />
    </div>
  )
}

function SpotifySearchResults({
  results,
  loading,
  query,
  onPick,
}: {
  results: SpotifySearchTrack[]
  loading: boolean
  query: string
  onPick: (track: SpotifySearchTrack, index: number) => void
}) {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-6 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    )
  }

  if (results.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-muted-foreground">
        {query.trim() ? "No results" : "Type to search songs"}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-0.5">
      {results.map((t, index) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onPick(t, index)}
          className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted"
        >
          <div className="h-8 w-8 shrink-0 overflow-hidden rounded bg-muted">
            {t.album.images[t.album.images.length - 1]?.url ? (
              <img
                src={t.album.images[t.album.images.length - 1]?.url}
                alt={t.album.name}
                className="h-full w-full object-cover"
              />
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium text-foreground">{t.name}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              {t.artists.map((a) => a.name).join(", ")}
            </div>
          </div>
        </button>
      ))}
    </div>
  )
}

export function SpotifyMiniPlayer() {
  const spotifyConnected = useAppSettingsStore((s) => s.settings?.spotifyConnected === true)
  const { isReady, isPlaying, track, durationMs, volume, error, lyricsOpen, setLyricsOpen, setQueue } = useSpotifyStore()
  const [volumeOpen, setVolumeOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<SpotifySearchTrack[]>([])
  const [searching, setSearching] = useState(false)
  const [displayPositionMs, setDisplayPositionMs] = useState(0)
  const [isSeeking, setIsSeeking] = useState(false)
  const [seekPreviewMs, setSeekPreviewMs] = useState(0)
  const initedRef = useRef(false)
  const transferredRef = useRef(false)

  useEffect(() => {
    if (!spotifyConnected || initedRef.current) return
    initedRef.current = true
    void initSpotifyPlayer()
  }, [spotifyConnected])

  useEffect(() => {
    if (isReady && !transferredRef.current) {
      transferredRef.current = true
      void transferPlaybackHere()
    }
  }, [isReady])

  // Position only arrives on SDK state-change events, not continuously —
  // extrapolate from wall-clock time in between so the slider actually moves.
  // Paused while the user is dragging so the drag isn't fought mid-gesture.
  useEffect(() => {
    function tick() {
      if (isSeeking) return
      const { progressMs, durationMs: dur, isPlaying: playing, positionUpdatedAt } = useSpotifyStore.getState()
      const estimated = playing ? progressMs + (Date.now() - positionUpdatedAt) : progressMs
      setDisplayPositionMs(Math.min(estimated, dur || estimated))
    }
    tick()
    const interval = setInterval(tick, 250)
    return () => clearInterval(interval)
  }, [isSeeking])

  useEffect(() => {
    if (!query.trim()) {
      setResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    let ignore = false
    const timeout = setTimeout(() => {
      void searchSpotifyTracks(query).then((tracks) => {
        if (!ignore) {
          setResults(tracks)
          setSearching(false)
        }
      })
    }, 350)
    return () => {
      ignore = true
      clearTimeout(timeout)
    }
  }, [query])

  if (!spotifyConnected) return null

  const albumArt = track?.album.images[track.album.images.length - 1]?.url
  const artistNames = track?.artists.map((a) => a.name).join(", ")

  async function handlePick(picked: SpotifySearchTrack, index: number) {
    // Queue the rest of this search so playback keeps going on its own once
    // the picked track ends — the "autoplay next song" the sidebar promises.
    setQueue(results.slice(index + 1))
    const ok = await playSpotifyTrack(picked.uri)
    if (ok) {
      setSearchOpen(false)
      setQuery("")
    }
  }

  return (
    <div className="flex flex-col gap-1.5 border-t border-border p-2">
      <Popover open={searchOpen} onOpenChange={setSearchOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={!isReady}
            className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
          >
            <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md bg-muted">
              {albumArt ? (
                <img src={albumArt} alt={track?.album.name ?? ""} className="h-full w-full object-cover" />
              ) : null}
              {isPlaying ? <EqualizerBadge /> : null}
            </div>

            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-foreground">
                {track?.name ?? (isReady ? "Find a song…" : error ? "Spotify error" : "Connecting…")}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {artistNames ?? (error ? error : isReady ? "Click to search" : "")}
              </div>
            </div>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" side="right" sideOffset={8} className="w-72 p-2">
          <Input
            autoFocus
            type="text"
            value={query}
            placeholder="Search songs…"
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 text-sm"
          />
          <div className="mt-2 max-h-72 overflow-y-auto">
            <SpotifySearchResults results={results} loading={searching} query={query} onPick={handlePick} />
          </div>
        </PopoverContent>
      </Popover>

      {track ? (
        <div className="flex items-center gap-1.5 px-1">
          <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
            {formatTime(isSeeking ? seekPreviewMs : displayPositionMs)}
          </span>
          <input
            type="range"
            min={0}
            max={durationMs || 0}
            step={1000}
            value={isSeeking ? seekPreviewMs : displayPositionMs}
            disabled={!isReady}
            onInput={(e) => {
              setIsSeeking(true)
              setSeekPreviewMs(Number(e.currentTarget.value))
            }}
            onPointerUp={() => {
              if (isSeeking) {
                void seekSpotifyTrack(seekPreviewMs)
                setIsSeeking(false)
              }
            }}
            onKeyUp={() => {
              if (isSeeking) {
                void seekSpotifyTrack(seekPreviewMs)
                setIsSeeking(false)
              }
            }}
            className="h-1 w-full flex-1 cursor-pointer accent-primary disabled:cursor-default"
            aria-label="Seek"
          />
          <span className="w-8 shrink-0 text-[10px] tabular-nums text-muted-foreground">
            {formatTime(durationMs)}
          </span>
        </div>
      ) : null}

      <div className="flex items-center justify-center gap-1">
        <button
          type="button"
          onClick={() => void prevSpotifyTrack()}
          disabled={!isReady}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          aria-label="Previous track"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void toggleSpotifyPlay()}
          disabled={!isReady}
          className="shrink-0 rounded-md p-1.5 text-foreground transition-colors hover:bg-muted disabled:opacity-40"
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => void nextSpotifyTrack()}
          disabled={!isReady}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          aria-label="Next track"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setLyricsOpen(!lyricsOpen)}
          disabled={!track}
          className={cn(
            "shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40",
            lyricsOpen && "bg-muted text-foreground"
          )}
          aria-label="Lyrics"
        >
          <Captions className="h-3.5 w-3.5" />
        </button>

        <Popover open={volumeOpen} onOpenChange={setVolumeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                "shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                volumeOpen && "bg-muted text-foreground"
              )}
              aria-label="Volume"
            >
              <VolumeIcon volume={volume} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" side="top" sideOffset={6} className="w-40 p-3">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => void setSpotifyVolume(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
