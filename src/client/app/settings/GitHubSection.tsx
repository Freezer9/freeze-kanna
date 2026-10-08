import { Check, Save } from "lucide-react"
import { useEffect, useState } from "react"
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

export function GitHubSection({
  state,
}: {
  state: Pick<KannaState, "appSettings" | "handleWriteAppSettings">
}) {
  const { appSettings, handleWriteAppSettings } = state
  const savedToken = appSettings?.githubActionsToken ?? ""
  const [draft, setDraft] = useState(savedToken)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setDraft(savedToken)
  }, [savedToken])

  async function commit() {
    const trimmed = draft.trim()
    if (trimmed === savedToken) return
    await handleWriteAppSettings({ githubActionsToken: trimmed || undefined })
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const dirty = draft.trim() !== savedToken

  return (
    <SettingsGroups>
      <SettingsGroup title="GitHub Actions">
        <SettingsRow
          def={SETTINGS_ROWS.githubActionsToken}
          description={
            <>
              Used by the GitHub Actions widget in the right sidebar.{" "}
              <a
                href="https://github.com/settings/tokens/new?scopes=repo,read:secrets"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground underline underline-offset-2 hover:text-foreground/70"
              >
                Create a token
              </a>{" "}
              with <code className="text-xs">repo</code> and <code className="text-xs">read:secrets</code> scopes.
            </>
          }
          wideControl
        >
          <SettingsField>
            <div className="flex w-full items-center gap-2 @2xl:w-auto">
              <Input
                type="password"
                value={draft}
                placeholder="ghp_…"
                onChange={(event) => { setDraft(event.target.value); setSaved(false) }}
                onKeyDown={(event) => handleSettingsInputKeyDown(event, () => void commit())}
                spellCheck={false}
                autoComplete="off"
                className={SETTINGS_CONTROL_CLASS}
              />
              <SettingsActionButton
                onClick={() => void commit()}
                disabled={!dirty}
                prominent={dirty}
                icon={saved ? <Check /> : <Save />}
              >
                {saved ? "Saved" : "Save"}
              </SettingsActionButton>
            </div>
          </SettingsField>
        </SettingsRow>
      </SettingsGroup>
    </SettingsGroups>
  )
}
