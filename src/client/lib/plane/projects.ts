import type { PlaneProjectSummary } from "../../../shared/plane"
import { initials } from "./board"
import { safeUrl } from "./html"

/** Archived projects hidden, the rest by name; with a query, every word of it in the name, prefix or description. */
export function filterProjects(projects: readonly PlaneProjectSummary[], query: string): PlaneProjectSummary[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean)
  return projects
    .filter((project) => !project.archived)
    .filter((project) => {
      if (words.length === 0) return true
      const haystack = `${project.name} ${project.identifier} ${project.description}`.toLowerCase()
      return words.every((word) => haystack.includes(word))
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

/** The emoji Plane stores as a code point ("128640") or as the character, else the name's initials. */
export function projectGlyph(project: Pick<PlaneProjectSummary, "emoji" | "name">): string {
  const emoji = project.emoji?.trim()
  if (emoji) {
    if (/^\d{3,7}$/u.test(emoji)) {
      try {
        return String.fromCodePoint(Number(emoji))
      } catch {
        return initials(project.name)
      }
    }
    return emoji
  }
  return initials(project.name)
}

/** "just now", "12s ago", "3 min ago": how old an answer is. */
export function formatAge(fetchedAt: number | null, now: number): string {
  if (fetchedAt === null) return ""
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000))
  if (seconds < 5) return "just now"
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.round(minutes / 60)} h ago`
}

/**
 * The project's issue list in Plane's own UI. The server sends no project URL,
 * so it is built from a work item's ("<base>/<workspace>/browse/HOR-1/"). Null
 * when there is no item to build it from or its URL has another shape.
 */
export function planeProjectUrl(items: ReadonlyArray<{ url: string }>, projectId: string): string | null {
  for (const item of items) {
    const url = safeUrl(item.url)
    const match = url?.match(/^(https?:\/\/[^?#]*?)\/browse\/[^/?#]+\/?(?:[?#].*)?$/iu)
    if (match) return `${match[1]}/projects/${encodeURIComponent(projectId)}/issues/`
  }
  return null
}
