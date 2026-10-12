import { type ReactNode } from "react"
import { parsePlaneHtml, type PlaneHtmlNode } from "../../lib/plane/html"
import { cn } from "../../lib/utils"

const LINK_CLASS = "text-primary underline underline-offset-2 break-words hover:opacity-80"

function renderNode(node: PlaneHtmlNode, key: number): ReactNode {
  if (node.type === "text") return node.text
  const children = node.children.map((child, index) => renderNode(child, index))
  switch (node.tag) {
    case "br": return <br key={key} />
    case "hr": return <hr key={key} className="my-3 border-border" />
    case "a":
      return node.href
        ? <a key={key} href={node.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>{children}</a>
        : <span key={key}>{children}</span>
    // An image is a link, not an <img>: nothing is loaded from an address a stranger wrote just by opening a task.
    case "img":
      return node.src
        ? <a key={key} href={node.src} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>{node.alt?.trim() || "Image"}</a>
        : null
    case "p": return <p key={key} className="my-1.5 break-words">{children}</p>
    case "div": return <div key={key} className="break-words">{children}</div>
    case "strong": return <strong key={key} className="font-semibold">{children}</strong>
    case "em": return <em key={key}>{children}</em>
    case "u": return <u key={key}>{children}</u>
    case "s": return <s key={key}>{children}</s>
    case "code": return <code key={key} className="rounded bg-muted px-1 py-px font-mono text-[0.85em]">{children}</code>
    case "pre": return <pre key={key} className="my-2 overflow-x-auto rounded-md bg-muted p-2 font-mono text-xs">{children}</pre>
    case "ul": return <ul key={key} className="my-1.5 list-disc pl-5">{children}</ul>
    case "ol": return <ol key={key} className="my-1.5 list-decimal pl-5">{children}</ol>
    case "li": return <li key={key}>{children}</li>
    case "h1": return <h3 key={key} className="mb-1 mt-3 text-base font-semibold">{children}</h3>
    case "h2": return <h3 key={key} className="mb-1 mt-3 text-sm font-semibold">{children}</h3>
    case "h3":
    case "h4": return <h4 key={key} className="mb-1 mt-2 text-sm font-medium">{children}</h4>
    case "blockquote": return <blockquote key={key} className="my-2 border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>
  }
}

/** Plane's HTML, sanitized by `parsePlaneHtml` and drawn as React elements: no `dangerouslySetInnerHTML` anywhere. */
export function PlaneHtml({ html, className }: { html: string; className?: string }) {
  const nodes = parsePlaneHtml(html)
  if (nodes.length === 0) return null
  return <div className={cn("text-sm text-foreground", className)}>{nodes.map((node, index) => renderNode(node, index))}</div>
}
