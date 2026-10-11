import type { SidebarData, SidebarProjectGroup } from "../../shared/types"

export function isCoworkGroup(group: Pick<SidebarProjectGroup, "kind">) {
  return group.kind === "cowork"
}

/** The groups that are projects. The same array comes back when there are no coworks, so memoized consumers keep their identity. */
export function projectGroupsOnly(groups: SidebarProjectGroup[]): SidebarProjectGroup[] {
  return groups.some(isCoworkGroup) ? groups.filter((group) => !isCoworkGroup(group)) : groups
}

export function withoutCoworks(data: SidebarData): SidebarData {
  const projectGroups = projectGroupsOnly(data.projectGroups)
  return projectGroups === data.projectGroups ? data : { ...data, projectGroups }
}

export function onlyCoworks(data: SidebarData): SidebarData {
  return { ...data, projectGroups: data.projectGroups.filter(isCoworkGroup) }
}

export function isCoworkProject(groups: readonly SidebarProjectGroup[], projectId: string | null | undefined) {
  return projectId != null && groups.some((group) => group.groupKey === projectId && isCoworkGroup(group))
}

/**
 * The cowork a chat's delete should remove, or null when it should only remove
 * the chat: not a cowork's chat, or a cowork that holds other chats too.
 */
export function coworkOfOnlyChat(groups: readonly SidebarProjectGroup[], chatId: string) {
  const group = groups.find((entry) => (
    entry.chats.some((chat) => chat.chatId === chatId)
    || (entry.archivedChats ?? []).some((chat) => chat.chatId === chatId)
  ))
  if (!group || !isCoworkGroup(group)) return null
  const chatCount = group.chats.length + (group.archivedChats?.length ?? 0)
  return chatCount === 1 ? { projectId: group.groupKey, title: group.realTitle, localPath: group.localPath } : null
}
