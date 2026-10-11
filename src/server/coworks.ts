import { mkdir, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { COWORKS_ROOT } from "../shared/branding"
import { resolveLocalPath } from "./paths"

export const COWORK_ARTIFACTS_DIR = "artifacts"
export const COWORK_MEMORY_DIR = "memory"
const COWORK_RULES_FILES = ["CLAUDE.md", "AGENTS.md"] as const

export function getCoworksRoot() {
  return resolveLocalPath(COWORKS_ROOT)
}

/** The rules every provider is told: seeded as CLAUDE.md/AGENTS.md and sent in the system prompt. */
export function buildCoworkRules() {
  return [
    "# Cowork",
    "",
    "This folder belongs to one chat. It is your whole workspace.",
    "",
    `- Work inside this folder. Do not read or change files outside it unless the user asks.`,
    `- Save finished deliverables (documents, reports, data, code the user asked for) in \`${COWORK_ARTIFACTS_DIR}/\`.`,
    `- Keep \`${COWORK_ARTIFACTS_DIR}/\` to the deliverable itself. Do not put dependency or build folders in it (\`node_modules\`, \`dist\`, \`build\`, \`venv\`, \`__pycache__\`, ...): install and build in a \`work/\` folder beside it and copy only the finished result in. Kanna hides those folders from the Artifacts list and leaves them out of downloads.`,
    `- Keep durable notes in \`${COWORK_MEMORY_DIR}/\`: facts about the user, decisions, preferences, and the state of ongoing work. Read the files there at the start of a session and update them when something worth keeping changes.`,
    `- Never store secrets in \`${COWORK_MEMORY_DIR}/\`.`,
    "",
  ].join("\n")
}

export function slugifyCoworkTitle(title: string) {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "")
  return slug || "cowork"
}

export interface CoworkFolder {
  dir: string
  title: string
}

/** Makes `<root>/<slug>-<shortid>/` with artifacts/, memory/ and the rules files. Existing files are never overwritten. */
export async function createCoworkFolder(title?: string, root = getCoworksRoot()): Promise<CoworkFolder> {
  const displayTitle = title?.trim() || "Cowork"
  const dir = path.join(root, `${slugifyCoworkTitle(displayTitle)}-${crypto.randomUUID().slice(0, 8)}`)
  await mkdir(path.join(dir, COWORK_ARTIFACTS_DIR), { recursive: true })
  await mkdir(path.join(dir, COWORK_MEMORY_DIR), { recursive: true })
  const rules = buildCoworkRules()
  for (const name of COWORK_RULES_FILES) {
    try {
      await writeFile(path.join(dir, name), rules, { flag: "wx" })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    }
  }
  return { dir, title: displayTitle }
}

/**
 * Whether a path sits below the Coworks root, by name alone (no disk access).
 * Provider session history knows cowork folders as plain paths, so project
 * discovery uses this to keep them off the project list.
 */
export function isPathInCoworksRoot(target: string, root = getCoworksRoot()) {
  const relative = path.relative(root, path.resolve(target))
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

/** Whether `target` really lies below `root` (symlinks resolved), and is not `root` itself. */
export async function isInsideRoot(target: string, root: string) {
  let realTarget: string
  let realRoot: string
  try {
    ;[realTarget, realRoot] = await Promise.all([realpath(target), realpath(root)])
  } catch {
    return false
  }
  const relative = path.relative(realRoot, realTarget)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

export async function isCoworkPath(target: string, root = getCoworksRoot()) {
  return isInsideRoot(target, root)
}

/** Deletes a cowork's folder. Refuses anything that is not below the Coworks root. */
export async function deleteCoworkFolder(dir: string, root = getCoworksRoot()) {
  if (!(await isInsideRoot(dir, root))) {
    throw new Error("Refusing to delete a folder outside the Coworks root")
  }
  await rm(dir, { recursive: true, force: true })
}
