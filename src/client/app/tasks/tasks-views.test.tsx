import { describe, expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import type { PlaneProjectSummary, PlaneState, PlaneWorkItem, PlaneWorkItemDetail } from "../../../shared/plane"
import { PlaneBoardView, PlaneBoardCard } from "./plane-board-view"
import { PlaneDetailContent } from "./plane-detail-panel"
import { PlaneHtml } from "./plane-html"
import { PlaneListRow, PlaneListView } from "./plane-list-view"
import { PlaneEmptyState, PlaneErrorState } from "./plane-states"
import { PlaneProjectCard } from "./tasks-projects-page"
import { ListTodo } from "lucide-react"

const todo: PlaneState = { id: "s1", name: "Todo", color: "#F59E0B", group: "unstarted" }
const done: PlaneState = { id: "s2", name: "Done", color: "#16A34A", group: "completed" }

function item(overrides: Partial<PlaneWorkItem> & { sequenceId: number }): PlaneWorkItem {
  return {
    id: `i${overrides.sequenceId}`,
    identifier: `HOR-${overrides.sequenceId}`,
    name: `Task ${overrides.sequenceId}`,
    priority: "medium",
    state: todo,
    labels: [],
    assignees: [],
    startDate: null,
    targetDate: null,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-02T00:00:00Z",
    completedAt: null,
    parentId: null,
    url: `https://plane.example.com/acme/browse/HOR-${overrides.sequenceId}/`,
    ...overrides,
  }
}

const noop = () => {}

describe("list", () => {
  test("a row shows the identifier, title and state, and an overdue target date is red", () => {
    const html = renderToStaticMarkup(
      <PlaneListRow item={item({ sequenceId: 7, name: "Fix <pump> leak", targetDate: "2026-09-01", priority: "urgent" })} today="2026-10-12" selected={false} onOpen={noop} />,
    )
    expect(html).toContain("HOR-7")
    expect(html).toContain("Fix &lt;pump&gt; leak")
    expect(html).toContain("Todo")
    expect(html).toContain("text-red-600")
    expect(html).toContain("Sep 1")
  })

  test("a finished item is not overdue", () => {
    const html = renderToStaticMarkup(
      <PlaneListRow item={item({ sequenceId: 8, state: done, targetDate: "2026-09-01" })} today="2026-10-12" selected={false} onOpen={noop} />,
    )
    expect(html).not.toContain("text-red-600")
  })

  test("more than 500 rows are drawn in a chunk with a Show more button", () => {
    const items = Array.from({ length: 520 }, (_, index) => item({ sequenceId: index + 1 }))
    const html = renderToStaticMarkup(<PlaneListView items={items} today="2026-10-12" selectedId={null} onOpen={noop} />)
    expect(html).toContain("Showing 500 of 520")
    expect(html).toContain("Show more")
    expect(html.match(/HOR-\d+/gu)?.length).toBe(500)
  })
})

describe("board", () => {
  test("columns follow the state groups and each card is a read-only button", () => {
    const html = renderToStaticMarkup(
      <PlaneBoardView states={[done, todo]} items={[item({ sequenceId: 1 }), item({ sequenceId: 2, state: done })]} today="2026-10-12" selectedId={null} onOpen={noop} />,
    )
    expect(html.indexOf("Todo")).toBeLessThan(html.indexOf("Done"))
    expect(html).toContain("HOR-1")
    expect(html).not.toContain("draggable")
  })

  test("a card marks an overdue date and the selected card", () => {
    const html = renderToStaticMarkup(
      <PlaneBoardCard item={item({ sequenceId: 3, targetDate: "2026-10-01" })} today="2026-10-12" selected onOpen={noop} />,
    )
    expect(html).toContain("text-red-600")
    expect(html).toContain('aria-current="true"')
  })
})

describe("projects and states", () => {
  test("a project card shows its glyph, name, prefix and description", () => {
    const project: PlaneProjectSummary = { id: "p1", identifier: "HOR", name: "Horizon", description: "Pipeline integrity", emoji: "128640", archived: false }
    const html = renderToStaticMarkup(<PlaneProjectCard project={project} onOpen={noop} />)
    expect(html).toContain("Horizon")
    expect(html).toContain("HOR")
    expect(html).toContain("Pipeline integrity")
    expect(html).toContain(String.fromCodePoint(128640))
  })

  test("the error state shows the message with retry and settings buttons", () => {
    const html = renderToStaticMarkup(<PlaneErrorState message="Plane is not configured" onRetry={noop} onOpenSettings={noop} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain("Plane is not configured")
    expect(html).toContain("Settings → Plane")
    expect(html).toContain("Try again")
  })

  test("the empty state shows its title and hint", () => {
    const html = renderToStaticMarkup(<PlaneEmptyState icon={ListTodo} title="No tasks" hint="Clear a filter" />)
    expect(html).toContain("No tasks")
    expect(html).toContain("Clear a filter")
  })
})

describe("sanitized HTML", () => {
  test("scripts, event handlers, javascript: links and inline images never reach the page", () => {
    const html = renderToStaticMarkup(
      <PlaneHtml html={'<p onclick="x()">Hi <b>there</b><script>alert(1)</script><a href="javascript:alert(2)">bad</a> <a href="https://example.com/a">good</a><img src="https://evil.example/t.png" alt="pic"></p><iframe src="https://evil.example"></iframe>'} />,
    )
    expect(html).not.toContain("<script")
    expect(html).not.toContain("alert(")
    expect(html).not.toContain("onclick")
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("<iframe")
    expect(html).not.toContain("<img")
    expect(html).toContain("<strong")
    expect(html).toContain('href="https://example.com/a"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('target="_blank"')
  })

  test("renders nothing for an empty description", () => {
    expect(renderToStaticMarkup(<PlaneHtml html="" />)).toBe("")
  })
})

describe("detail", () => {
  const parent = item({ sequenceId: 10, name: "Epic parent" })
  const child = item({ sequenceId: 12, name: "Child task", parentId: "i11" })
  const detail: PlaneWorkItemDetail = {
    ...item({ sequenceId: 11, name: "Main task", parentId: parent.id, assignees: [{ id: "u1", displayName: "Ada Lovelace" }] }),
    descriptionHtml: "<p>Do the <em>thing</em></p><script>steal()</script>",
    comments: [{ id: "c1", author: "Grace", createdAt: "2026-10-03T00:00:00Z", html: '<p>Looks <a href="javascript:x">odd</a></p>' }],
    links: [
      { id: "l1", title: "Spec", url: "https://example.com/spec" },
      { id: "l2", title: "Evil", url: "javascript:alert(1)" },
    ],
  }

  test("shows the sanitized description and comments, safe links, parent and sub-items", () => {
    const html = renderToStaticMarkup(<PlaneDetailContent detail={detail} boardItems={[parent, child, { ...child, id: "i11x", sequenceId: 13, parentId: "i11" }]} onOpen={noop} />)
    expect(html).toContain("Main task")
    expect(html).toContain("<em>thing</em>")
    expect(html).not.toContain("steal")
    expect(html).not.toContain("javascript:")
    expect(html).toContain("Grace")
    expect(html).toContain("Spec")
    expect(html).not.toContain("Evil")
    expect(html).toContain("Epic parent")
    expect(html).toContain("Sub-items (")
    expect(html).toContain("Ada Lovelace")
  })
})
