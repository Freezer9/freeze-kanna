import { CheckCircle2, ChevronRight, CircleDot, GitBranch, KeyRound, Loader2, Plus, RefreshCw, Settings, Variable, XCircle } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import type { GitHubActionsOverview, GitHubEnvDetail, GitHubSecret, GitHubVariable, GitHubWorkflowRun } from "../../../../shared/types"
import type { KannaSocket } from "../../../app/socket"
import { formatRelativeTime } from "../../../lib/formatters"
import { cn } from "../../../lib/utils"
import { Button } from "../../ui/button"
import { ContextMenuItem } from "../../ui/context-menu"
import { WidgetIconColumn, WidgetList, WidgetRow, WidgetStatic } from "./parts"
import { useWidgetExpanded, WidgetCard, WidgetPresence, WidgetSection } from "./WidgetCard"

const REFRESH_INTERVAL_MS = 30_000

// ---------------------------------------------------------------------------
// Shared inline add/edit form
// ---------------------------------------------------------------------------

function InlineForm({
  isSecret,
  showNameField,
  initialName = "",
  isSaving,
  onSave,
  onCancel,
}: {
  isSecret: boolean
  showNameField: boolean
  initialName?: string
  isSaving: boolean
  onSave: (name: string, value: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initialName)
  const [value, setValue] = useState("")
  const nameRef = useRef<HTMLInputElement>(null)
  const valueRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (showNameField) nameRef.current?.focus()
    else valueRef.current?.focus()
  }, [showNameField])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const n = showNameField ? name.trim() : initialName
    if (!n || !value) return
    onSave(n, value)
  }

  return (
    <form onSubmit={handleSubmit} className="mx-1.5 mb-1.5 space-y-1 rounded-lg border border-border bg-muted/40 p-2">
      {showNameField ? (
        <input
          ref={nameRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="NAME"
          spellCheck={false}
          autoComplete="off"
          disabled={isSaving}
          className="h-7 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
        />
      ) : (
        <div className="px-1 pb-0.5 font-mono text-xs text-muted-foreground">{initialName}</div>
      )}
      <input
        ref={valueRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={isSecret ? "secret value" : "value"}
        type={isSecret ? "password" : "text"}
        spellCheck={false}
        autoComplete="off"
        disabled={isSaving}
        className="h-7 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
      />
      <div className="flex gap-1 pt-0.5">
        <Button
          type="submit"
          size="sm"
          disabled={isSaving || !value || (showNameField && !name.trim())}
          className="h-6 px-2 text-xs"
        >
          {isSaving ? <Loader2 className="size-3 animate-spin" /> : "Save"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={isSaving}
          className="h-6 px-2 text-xs"
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}

function AddButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="none"
      onClick={onClick}
      disabled={disabled}
      className="h-6 w-6 text-muted-foreground hover:text-foreground"
      title="Add"
    >
      <Plus className="size-3.5" />
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Workflow Runs section
// ---------------------------------------------------------------------------

function runStatusIcon(run: GitHubWorkflowRun) {
  if (run.status === "in_progress" || run.status === "queued" || run.status === "waiting") {
    return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
  }
  if (run.conclusion === "success") return <CheckCircle2 className="size-3.5 text-success" />
  if (run.conclusion === "failure") return <XCircle className="size-3.5 text-destructive" />
  return <CircleDot className="size-3.5 text-muted-foreground" />
}

function RunsSection({ runs, expanded, onToggle }: {
  runs: GitHubWorkflowRun[]
  expanded: boolean
  onToggle: () => void
}) {
  return (
    <WidgetSection title="Workflow Runs" count={runs.length} expanded={expanded} onToggle={onToggle}>
      {runs.length === 0 ? (
        <WidgetStatic><span className="text-xs text-muted-foreground">No recent runs</span></WidgetStatic>
      ) : (
        <WidgetList>
          {runs.map((run) => (
            <WidgetRow
              key={run.id}
              icon={runStatusIcon(run)}
              title={run.name}
              subtitle={`${run.head_branch} · ${run.event}`}
              meta={formatRelativeTime(run.created_at)}
              onActivate={() => window.open(run.html_url, "_blank", "noopener,noreferrer")}
            />
          ))}
        </WidgetList>
      )}
    </WidgetSection>
  )
}

// ---------------------------------------------------------------------------
// Secrets CRUD section (reused for repo-level and env-level)
// ---------------------------------------------------------------------------

function SecretsSection({
  title,
  secrets,
  expanded,
  onToggle,
  disabled,
  onAdd,
  onUpdate,
  onDelete,
}: {
  title: string
  secrets: GitHubSecret[]
  expanded: boolean
  onToggle: () => void
  disabled: boolean
  onAdd: (name: string, value: string) => Promise<void>
  onUpdate: (name: string, value: string) => Promise<void>
  onDelete: (name: string) => Promise<void>
}) {
  const [adding, setAdding] = useState(false)
  const [editingName, setEditingName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function doAdd(name: string, value: string) {
    setSaving(true)
    try { await onAdd(name, value); setAdding(false) } finally { setSaving(false) }
  }

  async function doUpdate(name: string, value: string) {
    setSaving(true)
    try { await onUpdate(name, value); setEditingName(null) } finally { setSaving(false) }
  }

  async function doDelete(name: string) {
    setSaving(true)
    try { await onDelete(name) } finally { setSaving(false) }
  }

  return (
    <WidgetSection
      title={title}
      count={secrets.length || undefined}
      expanded={expanded}
      onToggle={onToggle}
      actions={
        <AddButton
          onClick={() => { setAdding(true); setEditingName(null) }}
          disabled={disabled || saving}
        />
      }
    >
      <WidgetList>
        {secrets.map((s) =>
          editingName === s.name ? (
            <InlineForm
              key={s.name}
              isSecret
              showNameField={false}
              initialName={s.name}
              isSaving={saving}
              onSave={(_, value) => void doUpdate(s.name, value)}
              onCancel={() => setEditingName(null)}
            />
          ) : (
            <WidgetRow
              key={s.name}
              icon={<KeyRound className="size-3.5" />}
              title={s.name}
              meta={formatRelativeTime(s.updated_at)}
              menu={
                <>
                  <ContextMenuItem onSelect={() => { setEditingName(s.name); setAdding(false) }}>
                    Update secret
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => void doDelete(s.name)}
                    className="text-destructive focus:text-destructive"
                  >
                    Delete
                  </ContextMenuItem>
                </>
              }
            />
          )
        )}
        {secrets.length === 0 && !adding && (
          <WidgetStatic><span className="text-xs text-muted-foreground">No secrets</span></WidgetStatic>
        )}
        {adding && (
          <InlineForm
            isSecret
            showNameField
            isSaving={saving}
            onSave={(name, value) => void doAdd(name, value)}
            onCancel={() => setAdding(false)}
          />
        )}
      </WidgetList>
    </WidgetSection>
  )
}

// ---------------------------------------------------------------------------
// Variables CRUD section (reused for repo-level and env-level)
// ---------------------------------------------------------------------------

function VariablesSection({
  title,
  variables,
  expanded,
  onToggle,
  disabled,
  onAdd,
  onUpdate,
  onDelete,
}: {
  title: string
  variables: GitHubVariable[]
  expanded: boolean
  onToggle: () => void
  disabled: boolean
  onAdd: (name: string, value: string) => Promise<void>
  onUpdate: (name: string, value: string) => Promise<void>
  onDelete: (name: string) => Promise<void>
}) {
  const [adding, setAdding] = useState(false)
  const [editingName, setEditingName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function doAdd(name: string, value: string) {
    setSaving(true)
    try { await onAdd(name, value); setAdding(false) } finally { setSaving(false) }
  }

  async function doUpdate(name: string, value: string) {
    setSaving(true)
    try { await onUpdate(name, value); setEditingName(null) } finally { setSaving(false) }
  }

  async function doDelete(name: string) {
    setSaving(true)
    try { await onDelete(name) } finally { setSaving(false) }
  }

  return (
    <WidgetSection
      title={title}
      count={variables.length || undefined}
      expanded={expanded}
      onToggle={onToggle}
      actions={
        <AddButton
          onClick={() => { setAdding(true); setEditingName(null) }}
          disabled={disabled || saving}
        />
      }
    >
      <WidgetList>
        {variables.map((v) =>
          editingName === v.name ? (
            <InlineForm
              key={v.name}
              isSecret={false}
              showNameField={false}
              initialName={v.name}
              isSaving={saving}
              onSave={(_, value) => void doUpdate(v.name, value)}
              onCancel={() => setEditingName(null)}
            />
          ) : (
            <WidgetRow
              key={v.name}
              icon={<Variable className="size-3.5" />}
              title={v.name}
              subtitle={v.value}
              menu={
                <>
                  <ContextMenuItem onSelect={() => { setEditingName(v.name); setAdding(false) }}>
                    Edit value
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => void doDelete(v.name)}
                    className="text-destructive focus:text-destructive"
                  >
                    Delete
                  </ContextMenuItem>
                </>
              }
            />
          )
        )}
        {variables.length === 0 && !adding && (
          <WidgetStatic><span className="text-xs text-muted-foreground">No variables</span></WidgetStatic>
        )}
        {adding && (
          <InlineForm
            isSecret={false}
            showNameField
            isSaving={saving}
            onSave={(name, value) => void doAdd(name, value)}
            onCancel={() => setAdding(false)}
          />
        )}
      </WidgetList>
    </WidgetSection>
  )
}

// ---------------------------------------------------------------------------
// Environment row (expandable, with CRUD for env secrets + env variables)
// ---------------------------------------------------------------------------

function EnvRow({ repoSlug, envName, socket }: {
  repoSlug: string
  envName: string
  socket: KannaSocket
}) {
  const [expanded, setExpanded] = useState(false)
  const [detail, setDetail] = useState<GitHubEnvDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const fetchedRef = useRef(false)
  const [envSecretsExpanded, setEnvSecretsExpanded] = useState(true)
  const [envVarsExpanded, setEnvVarsExpanded] = useState(true)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    try {
      const result = await socket.command<GitHubEnvDetail>({ type: "github.actions.getEnvDetail", repoSlug, envName })
      setDetail(result)
      fetchedRef.current = true
    } catch {
      // ignore — shown as "Failed to load"
    } finally {
      setLoading(false)
    }
  }, [socket, repoSlug, envName])

  const refreshDetail = useCallback(() => {
    void loadDetail()
  }, [loadDetail])

  const handleToggle = useCallback(() => {
    const next = !expanded
    setExpanded(next)
    if (next && !fetchedRef.current) void loadDetail()
  }, [expanded, loadDetail])

  async function handleAddSecret(name: string, value: string) {
    await socket.command({ type: "github.actions.setSecret", repoSlug, secretName: name, secretValue: value, envName })
    refreshDetail()
  }

  async function handleUpdateSecret(name: string, value: string) {
    await socket.command({ type: "github.actions.setSecret", repoSlug, secretName: name, secretValue: value, envName })
    refreshDetail()
  }

  async function handleDeleteSecret(name: string) {
    setDetail((d) => d ? { ...d, secrets: d.secrets.filter((s) => s.name !== name) } : d)
    await socket.command({ type: "github.actions.deleteSecret", repoSlug, secretName: name, envName })
    refreshDetail()
  }

  async function handleAddVar(name: string, value: string) {
    await socket.command({ type: "github.actions.setVariable", repoSlug, varName: name, varValue: value, envName, isNew: true })
    refreshDetail()
  }

  async function handleUpdateVar(name: string, value: string) {
    setDetail((d) => d ? { ...d, variables: d.variables.map((v) => v.name === name ? { ...v, value } : v) } : d)
    await socket.command({ type: "github.actions.setVariable", repoSlug, varName: name, varValue: value, envName, isNew: false })
    refreshDetail()
  }

  async function handleDeleteVar(name: string) {
    setDetail((d) => d ? { ...d, variables: d.variables.filter((v) => v.name !== name) } : d)
    await socket.command({ type: "github.actions.deleteVariable", repoSlug, varName: name, envName })
    refreshDetail()
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleToggle}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-transparent px-[5px] py-1.5 text-left text-sm hover:border-border hover:bg-muted"
      >
        <WidgetIconColumn>
          <ChevronRight className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-90")} />
        </WidgetIconColumn>
        <span className="min-w-0 flex-1 truncate text-foreground">{envName}</span>
        {loading && <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />}
      </button>

      {expanded ? (
        detail ? (
          <div className="ml-2 mt-0.5 divide-y divide-border overflow-hidden rounded-lg border border-border">
            <SecretsSection
              title="Secrets"
              secrets={detail.secrets}
              expanded={envSecretsExpanded}
              onToggle={() => setEnvSecretsExpanded((v) => !v)}
              disabled={false}
              onAdd={handleAddSecret}
              onUpdate={handleUpdateSecret}
              onDelete={handleDeleteSecret}
            />
            <VariablesSection
              title="Variables"
              variables={detail.variables}
              expanded={envVarsExpanded}
              onToggle={() => setEnvVarsExpanded((v) => !v)}
              disabled={false}
              onAdd={handleAddVar}
              onUpdate={handleUpdateVar}
              onDelete={handleDeleteVar}
            />
          </div>
        ) : !loading ? (
          <div className="ml-4 mt-0.5">
            <WidgetStatic><span className="text-xs text-muted-foreground">Failed to load</span></WidgetStatic>
          </div>
        ) : null
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main widget
// ---------------------------------------------------------------------------

export function GitHubActionsWidget({
  projectId,
  repoSlug,
  socket,
  active,
}: {
  projectId: string | null | undefined
  repoSlug: string | null | undefined
  socket: KannaSocket
  active: boolean
}) {
  const [data, setData] = useState<GitHubActionsOverview | null>(null)
  const [loading, setLoading] = useState(false)
  const [noToken, setNoToken] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutating, setMutating] = useState(false)

  const effectiveProjectId = projectId ?? "__global__"
  const [runsExpanded, setRunsExpanded] = useWidgetExpanded(effectiveProjectId, "githubRuns", 0)
  const [envsExpanded, setEnvsExpanded] = useWidgetExpanded(effectiveProjectId, "githubEnvs", 0)
  const [secretsExpanded, setSecretsExpanded] = useWidgetExpanded(effectiveProjectId, "githubSecrets", 0)
  const [varsExpanded, setVarsExpanded] = useWidgetExpanded(effectiveProjectId, "githubVars", 0)

  const fetchData = useCallback(async () => {
    if (!repoSlug) return
    setLoading(true)
    setError(null)
    try {
      const result = await socket.command<GitHubActionsOverview | { error: string }>({
        type: "github.actions.getOverview",
        repoSlug,
      })
      if (result && "error" in result && result.error === "no_token") {
        setNoToken(true)
        setData(null)
      } else {
        setNoToken(false)
        setData(result as GitHubActionsOverview)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch")
    } finally {
      setLoading(false)
    }
  }, [socket, repoSlug])

  useEffect(() => {
    if (!active || !repoSlug) return
    void fetchData()
    const interval = setInterval(() => void fetchData(), REFRESH_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [active, repoSlug, fetchData])

  async function withMutation(optimistic: () => void, command: () => Promise<unknown>) {
    setMutating(true)
    optimistic()
    try {
      await command()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed")
    } finally {
      setMutating(false)
      void fetchData()
    }
  }

  const now = () => new Date().toISOString()

  // Repo secrets
  async function handleAddSecret(name: string, value: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoSecrets: [...d.repoSecrets, { name, created_at: now(), updated_at: now() }] } : d),
      () => socket.command({ type: "github.actions.setSecret", repoSlug: repoSlug!, secretName: name, secretValue: value }),
    )
  }
  async function handleUpdateSecret(name: string, value: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoSecrets: d.repoSecrets.map((s) => s.name === name ? { ...s, updated_at: now() } : s) } : d),
      () => socket.command({ type: "github.actions.setSecret", repoSlug: repoSlug!, secretName: name, secretValue: value }),
    )
  }
  async function handleDeleteSecret(name: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoSecrets: d.repoSecrets.filter((s) => s.name !== name) } : d),
      () => socket.command({ type: "github.actions.deleteSecret", repoSlug: repoSlug!, secretName: name }),
    )
  }

  // Repo variables
  async function handleAddVar(name: string, value: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoVariables: [...d.repoVariables, { name, value, created_at: now(), updated_at: now() }] } : d),
      () => socket.command({ type: "github.actions.setVariable", repoSlug: repoSlug!, varName: name, varValue: value, isNew: true }),
    )
  }
  async function handleUpdateVar(name: string, value: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoVariables: d.repoVariables.map((v) => v.name === name ? { ...v, value, updated_at: now() } : v) } : d),
      () => socket.command({ type: "github.actions.setVariable", repoSlug: repoSlug!, varName: name, varValue: value, isNew: false }),
    )
  }
  async function handleDeleteVar(name: string) {
    await withMutation(
      () => setData((d) => d ? { ...d, repoVariables: d.repoVariables.filter((v) => v.name !== name) } : d),
      () => socket.command({ type: "github.actions.deleteVariable", repoSlug: repoSlug!, varName: name }),
    )
  }

  const show = Boolean(active && repoSlug)

  return (
    <WidgetPresence show={show}>
      <WidgetCard
        icon={<GitBranch />}
        title="GitHub Actions"
        actions={
          <Button
            type="button"
            variant="ghost"
            size="none"
            onClick={() => void fetchData()}
            disabled={loading}
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            title="Refresh"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        }
      >
        {!repoSlug ? (
          <WidgetStatic>
            <span className="text-xs text-muted-foreground">No GitHub remote detected</span>
          </WidgetStatic>
        ) : noToken ? (
          <WidgetStatic>
            <div className="flex items-start gap-2 text-xs text-muted-foreground">
              <Settings className="mt-0.5 size-3.5 shrink-0" />
              <span>Configure a GitHub PAT in Settings to enable this widget.</span>
            </div>
          </WidgetStatic>
        ) : error ? (
          <WidgetStatic>
            <span className="text-xs text-destructive">{error}</span>
          </WidgetStatic>
        ) : !data ? (
          <WidgetStatic>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>Loading…</span>
            </div>
          </WidgetStatic>
        ) : (
          <div className="divide-y divide-border">
            <RunsSection
              runs={data.runs}
              expanded={runsExpanded}
              onToggle={() => setRunsExpanded(!runsExpanded)}
            />

            {data.environments.length > 0 && (
              <WidgetSection
                title="Environments"
                count={data.environments.length}
                expanded={envsExpanded}
                onToggle={() => setEnvsExpanded(!envsExpanded)}
              >
                <WidgetList>
                  {data.environments.map((env) => (
                    <EnvRow
                      key={env.id}
                      repoSlug={repoSlug}
                      envName={env.name}
                      socket={socket}
                    />
                  ))}
                </WidgetList>
              </WidgetSection>
            )}

            <SecretsSection
              title="Repo Secrets"
              secrets={data.repoSecrets}
              expanded={secretsExpanded}
              onToggle={() => setSecretsExpanded(!secretsExpanded)}
              disabled={mutating}
              onAdd={handleAddSecret}
              onUpdate={handleUpdateSecret}
              onDelete={handleDeleteSecret}
            />

            <VariablesSection
              title="Repo Variables"
              variables={data.repoVariables}
              expanded={varsExpanded}
              onToggle={() => setVarsExpanded(!varsExpanded)}
              disabled={mutating}
              onAdd={handleAddVar}
              onUpdate={handleUpdateVar}
              onDelete={handleDeleteVar}
            />
          </div>
        )}
      </WidgetCard>
    </WidgetPresence>
  )
}
