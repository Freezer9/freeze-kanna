import { Check, ExternalLink, LogOut, Music2, Save, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Input } from "../../components/ui/input"
import type { KannaState } from "../useKannaState"
import { SETTINGS_ROWS } from "./registry"
import {
  SETTINGS_CONTROL_CLASS,
  SettingsActionButton,
  SettingsField,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  handleSettingsInputKeyDown,
} from "./shared"

export function SpotifySection({
  state,
}: {
  state: Pick<KannaState, "appSettings" | "handleWriteAppSettings">
}) {
  const { appSettings, handleWriteAppSettings } = state
  const location = useLocation()
  const navigate = useNavigate()

  const savedClientId = appSettings?.spotifyClientId ?? ""
  const secretSet = appSettings?.spotifyClientSecretSet === true
  const isConnected = appSettings?.spotifyConnected === true
  const accountName = appSettings?.spotifyAccountName

  const [clientIdDraft, setClientIdDraft] = useState(savedClientId)
  const [clientSecretDraft, setClientSecretDraft] = useState("")
  const [saved, setSaved] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)

  // Status message from OAuth redirect
  const [oauthNotice, setOauthNotice] = useState<{ type: "success" | "error"; message: string } | null>(null)

  useEffect(() => {
    setClientIdDraft(savedClientId)
  }, [savedClientId])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get("connected") === "true") {
      setOauthNotice({ type: "success", message: "Spotify account successfully connected!" })
      navigate(location.pathname, { replace: true })
    } else if (params.get("error")) {
      const err = params.get("error")
      setOauthNotice({
        type: "error",
        message: err === "missing_credentials"
          ? "Client ID and Client Secret must be saved before connecting."
          : `Failed to connect Spotify: ${err}`,
      })
      navigate(location.pathname, { replace: true })
    }
  }, [location.search, location.pathname, navigate])

  const isDirty = clientIdDraft.trim() !== savedClientId || clientSecretDraft.trim() !== ""

  async function handleSave() {
    const patch: Parameters<typeof handleWriteAppSettings>[0] = {
      spotifyClientId: clientIdDraft.trim() || undefined,
    }
    if (clientSecretDraft.trim()) {
      patch.spotifyClientSecret = clientSecretDraft.trim()
    }
    await handleWriteAppSettings(patch)
    setClientSecretDraft("")
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  async function handleClearSecret() {
    await handleWriteAppSettings({ clearSpotifyClientSecret: true })
    setClientSecretDraft("")
  }

  async function handleDisconnect() {
    setIsDisconnecting(true)
    try {
      const res = await fetch("/api/spotify/disconnect", { method: "POST" })
      if (res.ok) {
        setOauthNotice({ type: "success", message: "Spotify disconnected." })
      }
    } finally {
      setIsDisconnecting(false)
    }
  }

  function handleConnect() {
    const origin = window.location.origin
    const redirectUri = `${origin}/api/spotify/callback`
    const scopes = [
      "streaming",
      "user-read-email",
      "user-read-private",
      "user-read-playback-state",
      "user-modify-playback-state",
      "user-read-currently-playing",
    ].join(" ")

    const authUrl = new URL("https://accounts.spotify.com/authorize")
    authUrl.searchParams.set("client_id", savedClientId)
    authUrl.searchParams.set("response_type", "code")
    authUrl.searchParams.set("redirect_uri", redirectUri)
    authUrl.searchParams.set("scope", scopes)
    authUrl.searchParams.set("show_dialog", "true")
    // The server sits behind a reverse proxy (Tailscale serve), so it can't
    // reliably reconstruct the public https origin from the proxied request
    // it sees at the callback. The browser's own origin is authoritative —
    // smuggle it through `state` so the callback can rebuild the exact same
    // redirect_uri used here for the token exchange.
    authUrl.searchParams.set("state", origin)

    window.location.href = authUrl.toString()
  }

  const redirectUri = typeof window !== "undefined" ? `${window.location.origin}/api/spotify/callback` : ""

  return (
    <SettingsGroups>
      {oauthNotice && (
        <div
          className={`rounded-lg border p-3 text-sm flex items-center justify-between ${
            oauthNotice.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              : "border-red-500/30 bg-red-500/10 text-red-400"
          }`}
        >
          <span>{oauthNotice.message}</span>
          <button
            type="button"
            onClick={() => setOauthNotice(null)}
            className="text-xs opacity-70 hover:opacity-100 underline ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      <SettingsGroup title="Spotify Developer App">
        <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground space-y-1.5">
          <p className="font-medium text-foreground">How to configure Spotify integration:</p>
          <ol className="list-decimal list-inside space-y-1">
            <li>
              Go to the{" "}
              <a
                href="https://developer.spotify.com/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline underline-offset-2 hover:text-foreground/70 inline-flex items-center gap-0.5"
              >
                Spotify Developer Dashboard <ExternalLink className="h-3 w-3 inline" />
              </a>
              {" "}and create an app.
            </li>
            <li>
              In App Settings, set <span className="font-semibold text-foreground">Redirect URI</span> to:
              <code className="ml-1 px-1.5 py-0.5 rounded bg-muted text-foreground select-all font-mono">
                {redirectUri}
              </code>
            </li>
            <li>Copy the <strong>Client ID</strong> and <strong>Client Secret</strong> below, then click Save and Connect.</li>
          </ol>
        </div>

        <SettingsRow
          def={SETTINGS_ROWS.spotifyClientId}
          description="Your Spotify App Client ID."
          wideControl
        >
          <SettingsField>
            <Input
              type="text"
              value={clientIdDraft}
              placeholder="e.g. 7d8f9a0b1c2e3f4a5b6c7d8e9f0a1b2c"
              onChange={(e) => {
                setClientIdDraft(e.target.value)
                setSaved(false)
              }}
              onKeyDown={(e) => handleSettingsInputKeyDown(e, () => void handleSave())}
              spellCheck={false}
              autoComplete="off"
              className={SETTINGS_CONTROL_CLASS}
            />
          </SettingsField>
        </SettingsRow>

        <SettingsRow
          def={SETTINGS_ROWS.spotifyClientSecret}
          description={
            secretSet
              ? "A Client Secret is stored on the server. Enter a new value to replace it."
              : "Your Spotify App Client Secret. Kept on the server and never sent to clients."
          }
          wideControl
        >
          <SettingsField>
            <div className="flex w-full items-center gap-2 @2xl:w-auto">
              <Input
                type="password"
                value={clientSecretDraft}
                placeholder={secretSet ? "••••••••••••••••••••••••" : "Paste Client Secret…"}
                onChange={(e) => {
                  setClientSecretDraft(e.target.value)
                  setSaved(false)
                }}
                onKeyDown={(e) => handleSettingsInputKeyDown(e, () => void handleSave())}
                spellCheck={false}
                autoComplete="off"
                className={SETTINGS_CONTROL_CLASS}
              />
              {secretSet && !clientSecretDraft && (
                <SettingsActionButton
                  onClick={() => void handleClearSecret()}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Clear
                </SettingsActionButton>
              )}
            </div>
          </SettingsField>
        </SettingsRow>

        <div className="flex justify-end pt-1">
          <SettingsActionButton
            onClick={() => void handleSave()}
            disabled={!isDirty}
            prominent={isDirty}
            icon={saved ? <Check /> : <Save />}
          >
            {saved ? "Saved" : "Save Credentials"}
          </SettingsActionButton>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Account & Playback">
        <SettingsRow
          def={SETTINGS_ROWS.spotifyAccount}
          description="Authorize Kanna to stream audio via Spotify Web Playback SDK (Spotify Premium required)."
          wideControl
        >
          <SettingsField>
            {isConnected ? (
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Connected {accountName ? `as ${accountName}` : ""}
                </span>
                <SettingsActionButton
                  onClick={() => void handleDisconnect()}
                  disabled={isDisconnecting}
                  icon={<LogOut className="h-3.5 w-3.5" />}
                >
                  Disconnect
                </SettingsActionButton>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <SettingsActionButton
                  onClick={handleConnect}
                  disabled={!savedClientId || !secretSet}
                  prominent={Boolean(savedClientId && secretSet)}
                  icon={<Music2 className="h-3.5 w-3.5" />}
                >
                  Connect Spotify
                </SettingsActionButton>
                {(!savedClientId || !secretSet) && (
                  <span className="text-xs text-muted-foreground">Save Client ID & Secret first</span>
                )}
              </div>
            )}
          </SettingsField>
        </SettingsRow>
      </SettingsGroup>
    </SettingsGroups>
  )
}
