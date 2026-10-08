import _sodium from "libsodium-wrappers"
import type { GitHubActionsOverview, GitHubEnvDetail, GitHubEnvironment, GitHubSecret, GitHubVariable, GitHubWorkflowRun } from "../shared/types"

const BASE = "https://api.github.com"

async function ghFetch<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`GitHub API ${res.status}: ${text.slice(0, 200)}`)
  }
  return res.json() as Promise<T>
}

async function ghMutate(method: string, path: string, token: string, body?: unknown): Promise<void> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`GitHub API ${res.status}: ${text.slice(0, 200)}`)
  }
}

async function encryptSecret(value: string, b64Key: string): Promise<string> {
  await _sodium.ready
  const sodium = _sodium
  const binkey = sodium.from_base64(b64Key, sodium.base64_variants.ORIGINAL)
  const binsec = sodium.from_string(value)
  const encrypted = sodium.crypto_box_seal(binsec, binkey)
  return sodium.to_base64(encrypted, sodium.base64_variants.ORIGINAL)
}

async function getPublicKey(repoSlug: string, token: string, envName?: string): Promise<{ key_id: string; key: string }> {
  const path = envName
    ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/secrets/public-key`
    : `/repos/${repoSlug}/actions/secrets/public-key`
  return ghFetch<{ key_id: string; key: string }>(path, token)
}

export async function getActionsOverview(repoSlug: string, token: string): Promise<GitHubActionsOverview> {
  const [runsRes, envsRes, secretsRes, varsRes] = await Promise.allSettled([
    ghFetch<{ workflow_runs: GitHubWorkflowRun[] }>(`/repos/${repoSlug}/actions/runs?per_page=15`, token),
    ghFetch<{ environments: GitHubEnvironment[] }>(`/repos/${repoSlug}/environments?per_page=20`, token),
    ghFetch<{ secrets: GitHubSecret[] }>(`/repos/${repoSlug}/actions/secrets`, token),
    ghFetch<{ variables: GitHubVariable[] }>(`/repos/${repoSlug}/actions/variables`, token),
  ])

  return {
    runs: runsRes.status === "fulfilled" ? runsRes.value.workflow_runs : [],
    environments: envsRes.status === "fulfilled" ? (envsRes.value.environments ?? []) : [],
    repoSecrets: secretsRes.status === "fulfilled" ? (secretsRes.value.secrets ?? []) : [],
    repoVariables: varsRes.status === "fulfilled" ? (varsRes.value.variables ?? []) : [],
  }
}

export async function getEnvDetail(repoSlug: string, envName: string, token: string): Promise<GitHubEnvDetail> {
  const [secretsRes, varsRes] = await Promise.allSettled([
    ghFetch<{ secrets: GitHubSecret[] }>(`/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/secrets`, token),
    ghFetch<{ variables: GitHubVariable[] }>(`/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/variables`, token),
  ])

  return {
    secrets: secretsRes.status === "fulfilled" ? (secretsRes.value.secrets ?? []) : [],
    variables: varsRes.status === "fulfilled" ? (varsRes.value.variables ?? []) : [],
  }
}

export async function setSecret(repoSlug: string, secretName: string, value: string, token: string, envName?: string): Promise<void> {
  const { key_id, key } = await getPublicKey(repoSlug, token, envName)
  const encrypted_value = await encryptSecret(value, key)
  const path = envName
    ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/secrets/${encodeURIComponent(secretName)}`
    : `/repos/${repoSlug}/actions/secrets/${encodeURIComponent(secretName)}`
  await ghMutate("PUT", path, token, { encrypted_value, key_id })
}

export async function deleteSecret(repoSlug: string, secretName: string, token: string, envName?: string): Promise<void> {
  const path = envName
    ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/secrets/${encodeURIComponent(secretName)}`
    : `/repos/${repoSlug}/actions/secrets/${encodeURIComponent(secretName)}`
  await ghMutate("DELETE", path, token)
}

export async function setVariable(repoSlug: string, varName: string, value: string, token: string, envName?: string, isNew = false): Promise<void> {
  if (isNew) {
    const path = envName
      ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/variables`
      : `/repos/${repoSlug}/actions/variables`
    await ghMutate("POST", path, token, { name: varName, value })
  } else {
    const path = envName
      ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/variables/${encodeURIComponent(varName)}`
      : `/repos/${repoSlug}/actions/variables/${encodeURIComponent(varName)}`
    await ghMutate("PATCH", path, token, { name: varName, value })
  }
}

export async function deleteVariable(repoSlug: string, varName: string, token: string, envName?: string): Promise<void> {
  const path = envName
    ? `/repos/${repoSlug}/environments/${encodeURIComponent(envName)}/variables/${encodeURIComponent(varName)}`
    : `/repos/${repoSlug}/actions/variables/${encodeURIComponent(varName)}`
  await ghMutate("DELETE", path, token)
}
