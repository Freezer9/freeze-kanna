import { useEffect, useRef, useState } from "react"
import { useSpotifyStore } from "../../stores/spotifyStore"
import { fetchSpotifyLyrics, type SpotifyLyricsLine } from "../../lib/spotifyPlayer"
import { cn } from "../../lib/utils"
import "./spotify.css"

// Keeps the last few looked-up tracks around so toggling the panel off and
// back on, or a track repeating, doesn't re-hit lrclib.net.
const lyricsCache = new Map<string, { syncedLines: SpotifyLyricsLine[] | null; plainText: string | null }>()

function findActiveLineIndex(lines: SpotifyLyricsLine[], positionMs: number): number {
  let active = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= positionMs) active = i
    else break
  }
  return active
}

const NBSP = " "

/** One floating pill per line — the app's own background color at 75%
 *  opacity with a blurred backdrop, so it blends with the chat behind it
 *  instead of a mismatched gray box. Rendered only when there's text, so an
 *  empty prev/next slot stays invisible rather than showing an empty box. */
function LyricPill({ text, active }: { text: string | undefined; active: boolean }) {
  return (
    <div
      className={cn(
        "spotify-lyric-line rounded-md px-2.5 py-1 font-medium text-foreground",
        active ? "text-balance text-lg font-semibold" : "text-[0.5625rem] opacity-80",
        text ? "bg-background/75 backdrop-blur-md" : "bg-transparent"
      )}
    >
      {text || NBSP}
    </div>
  )
}

/** The current lyric line floating top-center, with the line before and
 *  after shown small above/below it — no card, no track info. Each line
 *  replays a fade-in when the active line changes. */
export function SpotifyLyricsOverlay() {
  const { lyricsOpen, track, isPlaying, progressMs, positionUpdatedAt } = useSpotifyStore()
  const [lines, setLines] = useState<SpotifyLyricsLine[] | null>(null)
  const [hasPlainFallback, setHasPlainFallback] = useState(false)
  const [loading, setLoading] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const trackIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!lyricsOpen || !track) return
    if (trackIdRef.current === track.id) return
    trackIdRef.current = track.id

    const cached = lyricsCache.get(track.id)
    if (cached) {
      setLines(cached.syncedLines)
      setHasPlainFallback(Boolean(cached.plainText))
      return
    }

    setLoading(true)
    setLines(null)
    setHasPlainFallback(false)
    const artist = track.artists[0]?.name ?? ""
    void fetchSpotifyLyrics(artist, track.name, track.durationMs).then((result) => {
      lyricsCache.set(track.id, { syncedLines: result.syncedLines, plainText: result.plainText })
      if (trackIdRef.current === track.id) {
        setLines(result.syncedLines)
        setHasPlainFallback(Boolean(result.plainText))
        setLoading(false)
      }
    })
  }, [lyricsOpen, track])

  useEffect(() => {
    if (!lyricsOpen || !lines) return

    function tick() {
      if (!lines) return
      const estimatedMs = isPlaying ? progressMs + (Date.now() - positionUpdatedAt) : progressMs
      setActiveIndex(findActiveLineIndex(lines, estimatedMs))
    }

    tick()
    if (!isPlaying) return
    const interval = setInterval(tick, 200)
    return () => clearInterval(interval)
  }, [lyricsOpen, lines, isPlaying, progressMs, positionUpdatedAt])

  if (!lyricsOpen || !track) return null

  const hasSynced = lines !== null && lines.length > 0

  return (
    <div className="spotify-lyrics-overlay pointer-events-none fixed left-1/2 top-6 z-50 flex w-full max-w-lg -translate-x-1/2 flex-col items-center gap-1 px-4 text-center">
      {hasSynced && lines ? (
        <>
          <LyricPill key={`prev-${activeIndex}`} text={lines[activeIndex - 1]?.text} active={false} />
          <LyricPill key={`active-${activeIndex}`} text={lines[activeIndex]?.text ?? NBSP} active />
          <LyricPill key={`next-${activeIndex}`} text={lines[activeIndex + 1]?.text} active={false} />
        </>
      ) : (
        <LyricPill
          text={loading ? "Finding lyrics…" : hasPlainFallback ? "Lyrics not time-synced" : "No lyrics found"}
          active
        />
      )}
    </div>
  )
}
