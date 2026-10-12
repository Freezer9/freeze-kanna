import { Check, Plug, Save, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import type { PlaneListProjectsResult } from "../../../shared/plane"
import { DEFAULT_PLANE_BASE_URL, DEFAULT_PLANE_WORKSPACE } from "../../../shared/types"
import { Input } from "../../components/ui/input"
import type { KannaState } from "../useKannaState"
import { describePlaneConnection, planeAddressPatch } from "./plane"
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

type ConnectionTest = { status: "idle" } | { status: "testing" } | { status: "ok"; message: string } | { status: "error"; message: string }

export function PlaneSection({
  state,
}: {
  state: Pick<KannaState, "appSettings" | "handleWriteAppSettings" | "socket">
}) {
  const { appSettings, handleWriteAppSettings, socket } = state
  const saved = {
    baseUrl: appSettings?.planeBaseUrl ?? DEFAULT_PLANE_BASE_URL,
    workspace: appSettings?.planeWorkspace ?? DEFAULT_PLANE_WORKSPACE,
  }
  const keySaved = appSettings?.planeApiKeySet === true
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl)
  const [workspace, setWorkspace] = useState(saved.workspace)
  const [apiKey, setApiKey] = useState("")
  const [replacingKey, setReplacingKey] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [test, setTest] = useState<ConnectionTest>({ status: "idle" })

  useEffect(() => {
    setBaseUrl(saved.baseUrl)
    setWorkspace(saved.workspace)
  }, [saved.baseUrl, saved.workspace])

  const addressPatch = planeAddressPatch({ baseUrl, workspace }, saved)
  const showKeyInput = !keySaved || replacingKey

  function flashSaved() {
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 2000)
  }

  async function saveAddress() {
    if (!addressPatch) return
    await handleWriteAppSettings(addressPatch)
    setTest({ status: "idle" })
    flashSaved()
  }

  async function saveKey() {
    const trimmed = apiKey.trim()
    if (!trimmed) return
    await handleWriteAppSettings({ planeApiKey: trimmed })
    setApiKey("")
    setReplacingKey(false)
    setTest({ status: "idle" })
  }

  async function clearKey() {
    await handleWriteAppSettings({ clearPlaneApiKey: true })
    setApiKey("")
    setReplacingKey(false)
    setTest({ status: "idle" })
  }

  async function testConnection() {
    setTest({ status: "testing" })
    try {
      const result = await socket.command<PlaneListProjectsResult>({ type: "plane.listProjects", force: true })
      setTest({ status: "ok", message: describePlaneConnection(result) })
    } catch (error) {
      setTest({ status: "error", message: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <SettingsGroups>
      <SettingsGroup title="Plane">
        <SettingsRow def={SETTINGS_ROWS.planeBaseUrl} wideControl>
          <SettingsField>
            <div className="flex w-full items-center gap-2 @2xl:w-auto">
              <Input
                value={baseUrl}
                placeholder={DEFAULT_PLANE_BASE_URL}
                onChange={(event) => { setBaseUrl(event.target.value); setJustSaved(false) }}
                onKeyDown={(event) => handleSettingsInputKeyDown(event, () => void saveAddress())}
                spellCheck={false}
                autoComplete="off"
                className={SETTINGS_CONTROL_CLASS}
              />
              <SettingsActionButton
                onClick={() => void saveAddress()}
                disabled={!addressPatch}
                prominent={Boolean(addressPatch)}
                icon={justSaved && !addressPatch ? <Check /> : <Save />}
              >
                {justSaved && !addressPatch ? "Saved" : "Save"}
              </SettingsActionButton>
            </div>
          </SettingsField>
        </SettingsRow>
        <SettingsRow def={SETTINGS_ROWS.planeWorkspace} wideControl>
          <SettingsField>
            <div className="flex w-full items-center gap-2 @2xl:w-auto">
              <Input
                value={workspace}
                placeholder={DEFAULT_PLANE_WORKSPACE}
                onChange={(event) => { setWorkspace(event.target.value); setJustSaved(false) }}
                onKeyDown={(event) => handleSettingsInputKeyDown(event, () => void saveAddress())}
                spellCheck={false}
                autoComplete="off"
                className={SETTINGS_CONTROL_CLASS}
              />
            </div>
          </SettingsField>
        </SettingsRow>
        <SettingsRow def={SETTINGS_ROWS.planeApiKey} wideControl>
          <SettingsField>
            <div className="flex w-full items-center gap-2 @2xl:w-auto">
              {showKeyInput ? (
                <>
                  <Input
                    type="password"
                    value={apiKey}
                    placeholder="plane_api_…"
                    onChange={(event) => setApiKey(event.target.value)}
                    onKeyDown={(event) => handleSettingsInputKeyDown(event, () => void saveKey())}
                    spellCheck={false}
                    autoComplete="off"
                    className={SETTINGS_CONTROL_CLASS}
                  />
                  <SettingsActionButton
                    onClick={() => void saveKey()}
                    disabled={!apiKey.trim()}
                    prominent={Boolean(apiKey.trim())}
                    icon={<Save />}
                  >
                    Save
                  </SettingsActionButton>
                  {replacingKey ? (
                    <SettingsActionButton onClick={() => { setReplacingKey(false); setApiKey("") }}>Cancel</SettingsActionButton>
                  ) : null}
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Check className="size-4" />Key saved</span>
                  <SettingsActionButton onClick={() => setReplacingKey(true)}>Replace</SettingsActionButton>
                  <SettingsActionButton onClick={() => void clearKey()} icon={<Trash2 />}>Clear</SettingsActionButton>
                </>
              )}
            </div>
          </SettingsField>
        </SettingsRow>
        <SettingsRow
          title="Test connection"
          description={
            test.status === "ok" ? test.message
              : test.status === "error" ? <span className="text-destructive dark:text-red-400">{test.message}</span>
                : "Asks Plane for your projects, using what is saved above."
          }
          wideControl
        >
          <SettingsField>
            <SettingsActionButton
              onClick={() => void testConnection()}
              disabled={test.status === "testing" || !keySaved}
              icon={<Plug />}
            >
              {test.status === "testing" ? "Testing…" : "Test connection"}
            </SettingsActionButton>
          </SettingsField>
        </SettingsRow>
      </SettingsGroup>
    </SettingsGroups>
  )
}
