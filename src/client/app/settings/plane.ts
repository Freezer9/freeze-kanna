import type { AppSettingsPatch } from "../../../shared/types"
import type { PlaneListProjectsResult } from "../../../shared/plane"

/** What "Test connection" says when Plane answered: archived projects are not counted. */
export function describePlaneConnection(result: Pick<PlaneListProjectsResult, "projects">): string {
  const count = result.projects.filter((project) => !project.archived).length
  return `Connected: ${count} ${count === 1 ? "project" : "projects"}`
}

/**
 * The patch that saves the address and workspace. An empty field resets it to
 * the default, and nothing is sent when neither changed.
 */
export function planeAddressPatch(
  draft: { baseUrl: string; workspace: string },
  saved: { baseUrl: string; workspace: string },
): AppSettingsPatch | null {
  const baseUrl = draft.baseUrl.trim()
  const workspace = draft.workspace.trim()
  const patch: AppSettingsPatch = {}
  if (baseUrl !== saved.baseUrl) patch.planeBaseUrl = baseUrl
  if (workspace !== saved.workspace) patch.planeWorkspace = workspace
  return Object.keys(patch).length > 0 ? patch : null
}
