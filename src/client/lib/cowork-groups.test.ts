import { describe, expect, test } from "bun:test"
import type { SidebarChatRow, SidebarData, SidebarProjectGroup } from "../../shared/types"
import { coworkOfOnlyChat, isCoworkProject, onlyCoworks, projectGroupsOnly, withoutCoworks } from "./cowork-groups"

function row(chatId: string): SidebarChatRow {
  return {
    _id: chatId,
    _creationTime: 1,
    chatId,
    title: chatId,
    status: "idle",
    unread: false,
    localPath: "/x",
    provider: "claude",
    hasAutomation: false,
  }
}

function group(groupKey: string, extra: Partial<SidebarProjectGroup> = {}): SidebarProjectGroup {
  const chats = [row(`${groupKey}-chat`)]
  return {
    groupKey,
    title: groupKey,
    realTitle: `${groupKey} real`,
    localPath: `/path/${groupKey}`,
    chats,
    previewChats: chats,
    olderChats: [],
    defaultCollapsed: false,
    ...extra,
  }
}

const project = group("project")
const cowork = group("cowork", { kind: "cowork" })

describe("cowork groups", () => {
  test("projectGroupsOnly drops coworks and returns the same array when there are none", () => {
    expect(projectGroupsOnly([project, cowork])).toEqual([project])
    const groups = [project]
    expect(projectGroupsOnly(groups)).toBe(groups)
  })

  test("withoutCoworks keeps the same data object when nothing is dropped", () => {
    const plain: SidebarData = { projectGroups: [project] }
    expect(withoutCoworks(plain)).toBe(plain)
    expect(withoutCoworks({ projectGroups: [project, cowork] }).projectGroups).toEqual([project])
  })

  test("onlyCoworks keeps just the coworks", () => {
    expect(onlyCoworks({ projectGroups: [project, cowork] }).projectGroups).toEqual([cowork])
  })

  test("isCoworkProject recognises a cowork's project id only", () => {
    expect(isCoworkProject([project, cowork], "cowork")).toBe(true)
    expect(isCoworkProject([project, cowork], "project")).toBe(false)
    expect(isCoworkProject([project, cowork], null)).toBe(false)
  })

  test("coworkOfOnlyChat names the cowork only when the chat is the only one in it", () => {
    expect(coworkOfOnlyChat([project, cowork], "cowork-chat")).toEqual({
      projectId: "cowork",
      title: "cowork real",
      localPath: "/path/cowork",
    })
    expect(coworkOfOnlyChat([project, cowork], "project-chat")).toBeNull()
    expect(coworkOfOnlyChat([project, cowork], "missing")).toBeNull()

    const shared = group("shared", { kind: "cowork", chats: [row("a"), row("b")] })
    expect(coworkOfOnlyChat([shared], "a")).toBeNull()

    const withArchived = group("kept", { kind: "cowork", chats: [row("live")], archivedChats: [row("old")] })
    expect(coworkOfOnlyChat([withArchived], "live")).toBeNull()
    expect(coworkOfOnlyChat([withArchived], "old")).toBeNull()
  })
})
