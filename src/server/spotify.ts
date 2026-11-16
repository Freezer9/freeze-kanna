import type { AppSettingsManager } from "./app-settings"

/**
 * The server sits behind a reverse proxy (Tailscale serve), so `url.origin`
 * on the incoming request reflects the proxied connection (e.g. plain http
 * to 127.0.0.1), not the public https origin the browser actually used. The
 * authorize request smuggles that real origin through `state` — validate and
 * use it so the redirect_uri we send to Spotify's token exchange matches the
 * one from the original /authorize call exactly. Falls back to url.origin
 * for direct (non-proxied) setups where state is absent.
 */
function resolvePublicOrigin(url: URL): string {
  const state = url.searchParams.get("state")
  if (state) {
    try {
      const parsed = new URL(state)
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.pathname === "/" && !parsed.search) {
        return `${parsed.protocol}//${parsed.host}`
      }
    } catch {
      // fall through to url.origin below
    }
  }
  return url.origin
}

/**
 * Returns a live access token, refreshing via the stored refresh_token when
 * the cached one has expired. Shared by every endpoint that calls Spotify's
 * Web API on the user's behalf (token handoff to the SDK, search, play).
 */
async function getValidAccessToken(
  appSettings: AppSettingsManager
): Promise<{ accessToken: string } | { error: string; status: number }> {
  const config = appSettings.getSpotifyConfig()
  if (!config.refreshToken || !config.clientId || !config.clientSecret) {
    return { error: "not_connected", status: 401 }
  }

  const now = Date.now()
  if (config.accessToken && config.tokenExpiresAt > now + 60_000) {
    return { accessToken: config.accessToken }
  }

  try {
    const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")
    const refreshRes = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: config.refreshToken,
      }).toString(),
    })

    const refreshData = (await refreshRes.json()) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      error?: string
      error_description?: string
    }

    if (!refreshRes.ok || !refreshData.access_token) {
      return { error: refreshData.error || "refresh_failed", status: 401 }
    }

    await appSettings.setSpotifyTokens({
      accessToken: refreshData.access_token,
      refreshToken: refreshData.refresh_token || config.refreshToken,
      expiresIn: refreshData.expires_in ?? 3600,
      accountName: config.accountName,
    })

    return { accessToken: refreshData.access_token }
  } catch (err) {
    console.error("[spotify] Token refresh failed:", err)
    return { error: "refresh_network_error", status: 500 }
  }
}

export async function handleSpotify(
  req: Request,
  url: URL,
  appSettings: AppSettingsManager
): Promise<Response | null> {
  // 1. OAuth Callback: GET /api/spotify/callback
  if (url.pathname === "/api/spotify/callback") {
    const origin = resolvePublicOrigin(url)
    const code = url.searchParams.get("code")
    const error = url.searchParams.get("error")

    if (error) {
      return Response.redirect(`${origin}/settings/spotify?error=${encodeURIComponent(error)}`, 302)
    }

    if (!code) {
      return Response.redirect(`${origin}/settings/spotify?error=no_code`, 302)
    }

    const config = appSettings.getSpotifyConfig()
    if (!config.clientId || !config.clientSecret) {
      return Response.redirect(`${origin}/settings/spotify?error=missing_credentials`, 302)
    }

    try {
      const redirectUri = `${origin}/api/spotify/callback`
      const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")

      const tokenRes = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${basicAuth}`,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
        }).toString(),
      })

      const tokenData = (await tokenRes.json()) as {
        access_token?: string
        refresh_token?: string
        expires_in?: number
        error?: string
        error_description?: string
      }

      if (!tokenRes.ok || !tokenData.access_token) {
        const errMsg = tokenData.error_description || tokenData.error || "token_exchange_failed"
        return Response.redirect(`${origin}/settings/spotify?error=${encodeURIComponent(errMsg)}`, 302)
      }

      // Fetch user profile for display name
      let accountName = ""
      try {
        const userRes = await fetch("https://api.spotify.com/v1/me", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        })
        if (userRes.ok) {
          const userData = (await userRes.json()) as { display_name?: string; id?: string }
          accountName = userData.display_name || userData.id || ""
        }
      } catch (e) {
        console.warn("[spotify] Could not fetch user profile:", e)
      }

      await appSettings.setSpotifyTokens({
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresIn: tokenData.expires_in ?? 3600,
        accountName,
      })

      return Response.redirect(`${origin}/settings/spotify?connected=true`, 302)
    } catch (err) {
      console.error("[spotify] OAuth callback error:", err)
      return Response.redirect(
        `${origin}/settings/spotify?error=${encodeURIComponent(err instanceof Error ? err.message : String(err))}`,
        302
      )
    }
  }

  // 2. Fetch fresh access token: GET /api/spotify/token
  if (url.pathname === "/api/spotify/token") {
    if (req.method !== "GET") {
      return new Response("Method not allowed", { status: 405 })
    }

    const result = await getValidAccessToken(appSettings)
    if ("error" in result) {
      return Response.json({ error: result.error }, { status: result.status })
    }

    const config = appSettings.getSpotifyConfig()
    return Response.json({
      accessToken: result.accessToken,
      expiresIn: Math.max(0, Math.floor((config.tokenExpiresAt - Date.now()) / 1000)),
    })
  }

  // 3. Disconnect: POST /api/spotify/disconnect
  if (url.pathname === "/api/spotify/disconnect") {
    if (req.method !== "POST") {
      return new Response("Method not allowed", { status: 405 })
    }
    await appSettings.clearSpotifyTokens()
    return Response.json({ success: true })
  }

  // 4. Transfer playback: PUT /api/spotify/transfer
  if (url.pathname === "/api/spotify/transfer") {
    if (req.method !== "PUT") {
      return new Response("Method not allowed", { status: 405 })
    }

    const config = appSettings.getSpotifyConfig()
    if (!config.accessToken) {
      return Response.json({ error: "not_connected" }, { status: 401 })
    }

    try {
      const body = (await req.json()) as { deviceId?: string; play?: boolean }
      if (!body.deviceId) {
        return Response.json({ error: "missing_deviceId" }, { status: 400 })
      }

      const transferRes = await fetch("https://api.spotify.com/v1/me/player", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          device_ids: [body.deviceId],
          play: body.play ?? false,
        }),
      })

      if (!transferRes.ok && transferRes.status !== 204) {
        const text = await transferRes.text()
        return Response.json({ error: "transfer_failed", detail: text }, { status: transferRes.status })
      }

      return Response.json({ success: true })
    } catch (err) {
      return Response.json({ error: "transfer_error" }, { status: 500 })
    }
  }

  // 5. Search tracks: GET /api/spotify/search?q=...
  if (url.pathname === "/api/spotify/search") {
    if (req.method !== "GET") {
      return new Response("Method not allowed", { status: 405 })
    }

    const q = url.searchParams.get("q")?.trim()
    if (!q) {
      return Response.json({ tracks: [] })
    }

    const result = await getValidAccessToken(appSettings)
    if ("error" in result) {
      return Response.json({ error: result.error }, { status: result.status })
    }

    try {
      const searchUrl = new URL("https://api.spotify.com/v1/search")
      searchUrl.searchParams.set("q", q)
      searchUrl.searchParams.set("type", "track")
      searchUrl.searchParams.set("limit", "8")

      const searchRes = await fetch(searchUrl, {
        headers: { Authorization: `Bearer ${result.accessToken}` },
      })

      if (!searchRes.ok) {
        return Response.json({ error: "search_failed" }, { status: searchRes.status })
      }

      const data = (await searchRes.json()) as {
        tracks?: {
          items: {
            id: string
            name: string
            uri: string
            duration_ms: number
            artists: { name: string }[]
            album: { name: string; images: { url: string }[] }
          }[]
        }
      }

      const tracks = (data.tracks?.items ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        uri: t.uri,
        durationMs: t.duration_ms,
        artists: t.artists.map((a) => ({ name: a.name })),
        album: { name: t.album.name, images: t.album.images },
      }))

      return Response.json({ tracks })
    } catch (err) {
      console.error("[spotify] Search failed:", err)
      return Response.json({ error: "search_network_error" }, { status: 500 })
    }
  }

  // 6. Play a track: PUT /api/spotify/play
  if (url.pathname === "/api/spotify/play") {
    if (req.method !== "PUT") {
      return new Response("Method not allowed", { status: 405 })
    }

    const result = await getValidAccessToken(appSettings)
    if ("error" in result) {
      return Response.json({ error: result.error }, { status: result.status })
    }

    try {
      const body = (await req.json()) as { uri?: string; deviceId?: string }
      if (!body.uri || !body.deviceId) {
        return Response.json({ error: "missing_uri_or_deviceId" }, { status: 400 })
      }

      const playUrl = new URL("https://api.spotify.com/v1/me/player/play")
      playUrl.searchParams.set("device_id", body.deviceId)

      const playRes = await fetch(playUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${result.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ uris: [body.uri] }),
      })

      if (!playRes.ok && playRes.status !== 204) {
        const text = await playRes.text()
        return Response.json({ error: "play_failed", detail: text }, { status: playRes.status })
      }

      return Response.json({ success: true })
    } catch (err) {
      return Response.json({ error: "play_network_error" }, { status: 500 })
    }
  }

  // 7. Synced lyrics: GET /api/spotify/lyrics?artist=...&title=...&duration=<seconds>
  // lrclib.net is a free, keyless lyrics API — no Spotify token involved.
  if (url.pathname === "/api/spotify/lyrics") {
    if (req.method !== "GET") {
      return new Response("Method not allowed", { status: 405 })
    }

    const artist = url.searchParams.get("artist")?.trim()
    const title = url.searchParams.get("title")?.trim()
    const duration = url.searchParams.get("duration")?.trim()
    if (!artist || !title) {
      return Response.json({ error: "missing_params" }, { status: 400 })
    }

    try {
      const lyricsUrl = new URL("https://lrclib.net/api/get")
      lyricsUrl.searchParams.set("artist_name", artist)
      lyricsUrl.searchParams.set("track_name", title)
      if (duration) lyricsUrl.searchParams.set("duration", duration)

      const lyricsRes = await fetch(lyricsUrl, {
        headers: { "User-Agent": "Kanna/1.0 (+https://github.com/) personal self-hosted use" },
      })

      if (!lyricsRes.ok) {
        return Response.json({ syncedLyrics: null, plainLyrics: null })
      }

      const data = (await lyricsRes.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null }
      return Response.json({
        syncedLyrics: data.syncedLyrics ?? null,
        plainLyrics: data.plainLyrics ?? null,
      })
    } catch (err) {
      console.error("[spotify] Lyrics lookup failed:", err)
      return Response.json({ syncedLyrics: null, plainLyrics: null })
    }
  }

  return null
}
