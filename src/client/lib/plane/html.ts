/**
 * Plane's descriptions and comments are HTML written by other people. They are
 * never put in the page as HTML: this parses them into a small tree of allowed
 * elements, which the client renders as React elements. Anything not on the
 * list is dropped (scripts and styles with their content) or unwrapped (an
 * unknown tag keeps its text), and no attribute survives except a checked
 * `href` on a link and a checked `src` and `alt` on an image.
 */

export type PlaneHtmlNode =
  | { type: "text"; text: string }
  | { type: "el"; tag: PlaneHtmlTag; href?: string; src?: string; alt?: string; children: PlaneHtmlNode[] }

export type PlaneHtmlTag =
  | "p" | "br" | "hr" | "strong" | "em" | "u" | "s" | "code" | "pre" | "ul" | "ol" | "li"
  | "a" | "h1" | "h2" | "h3" | "h4" | "blockquote" | "img" | "div"

/** Tags renamed to the one we render. */
const TAG_ALIASES: Record<string, PlaneHtmlTag> = {
  p: "p", br: "br", hr: "hr", strong: "strong", b: "strong", em: "em", i: "em", u: "u",
  s: "s", del: "s", strike: "s", code: "code", pre: "pre", ul: "ul", ol: "ol", li: "li",
  a: "a", h1: "h1", h2: "h2", h3: "h3", h4: "h4", h5: "h4", h6: "h4",
  blockquote: "blockquote", img: "img", div: "div",
}

const VOID_TAGS = new Set<PlaneHtmlTag>(["br", "hr", "img"])

/** Elements whose whole content goes with them. */
const DROP_WITH_CONTENT = new Set([
  "script", "style", "iframe", "object", "embed", "noscript", "template", "textarea",
  "svg", "math", "head", "title", "select", "option", "button", "form",
])

/** Opening one of these ends an open paragraph, as in HTML (and keeps React from warning about a block inside a <p>). */
const CLOSES_PARAGRAPH = new Set<PlaneHtmlTag>(["p", "div", "ul", "ol", "pre", "blockquote", "h1", "h2", "h3", "h4", "hr"])

const MAX_INPUT_LENGTH = 200_000
const MAX_DEPTH = 20

const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<|[^<]+/gu
const ATTRIBUTE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: String.fromCharCode(0xa0) }

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z]+));/gu, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? whole
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number.parseInt(decimal!, 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return String.fromCharCode(0xfffd)
    return String.fromCodePoint(code)
  })
}

/** Characters a browser skips inside a URL scheme, or that hide one: controls, spaces, soft hyphen, zero-width and line separators, BOM. */
function stripUrlNoise(value: string): string {
  let out = ""
  for (const char of value) {
    const code = char.codePointAt(0)!
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0xad || (code >= 0x200b && code <= 0x200f) || code === 0x2028 || code === 0x2029 || code === 0xfeff) continue
    out += char
  }
  return out
}

/** An absolute http(s) URL with the characters browsers ignore taken out, or null. */
export function safeUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null
  // Decode first, so `jav&#x61;script:` is seen as what the browser would see.
  const cleaned = stripUrlNoise(decodeEntities(raw))
  return /^https?:\/\/[^/?#][^\s]*$/iu.test(cleaned) ? cleaned : null
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1]!.toLowerCase()
    if (name in attributes) continue
    attributes[name] = match[2] ?? match[3] ?? match[4] ?? ""
  }
  return attributes
}

interface Frame {
  tag: PlaneHtmlTag
  node: Extract<PlaneHtmlNode, { type: "el" }>
}

export function parsePlaneHtml(html: string): PlaneHtmlNode[] {
  const root: PlaneHtmlNode[] = []
  const stack: Frame[] = []
  const currentChildren = () => (stack.length > 0 ? stack[stack.length - 1]!.node.children : root)

  let skipTag: string | null = null
  let skipDepth = 0

  const pushText = (text: string) => {
    if (text === "") return
    const children = currentChildren()
    const last = children[children.length - 1]
    if (last?.type === "text") last.text += text
    else children.push({ type: "text", text })
  }

  for (const match of html.slice(0, MAX_INPUT_LENGTH).matchAll(TOKEN)) {
    const [token, closing, rawName, rawAttributes] = match
    if (token.startsWith("<!--")) continue

    if (rawName === undefined) {
      if (skipTag === null) pushText(decodeEntities(token))
      continue
    }

    const name = rawName.toLowerCase()
    const isClosing = closing === "/"

    if (skipTag !== null) {
      if (name === skipTag) {
        if (isClosing) {
          skipDepth -= 1
          if (skipDepth === 0) skipTag = null
        } else if (!token.endsWith("/>")) {
          skipDepth += 1
        }
      }
      continue
    }

    if (DROP_WITH_CONTENT.has(name)) {
      if (!isClosing && !token.endsWith("/>")) {
        skipTag = name
        skipDepth = 1
      }
      continue
    }

    const tag = TAG_ALIASES[name]
    if (!tag) continue // an unknown tag is unwrapped: its text stays

    if (isClosing) {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index]!.tag === tag) {
          stack.length = index
          break
        }
      }
      continue
    }

    if (stack.length >= MAX_DEPTH) continue

    if (CLOSES_PARAGRAPH.has(tag)) {
      let paragraph = -1
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index]?.tag === "p") {
          paragraph = index
          break
        }
      }
      if (paragraph !== -1) stack.length = paragraph
    }

    const attributes = parseAttributes(rawAttributes ?? "")
    const node: Extract<PlaneHtmlNode, { type: "el" }> = { type: "el", tag, children: [] }
    if (tag === "a") {
      const href = safeUrl(attributes.href)
      if (!href) continue // a link with no safe target is just its text
      node.href = href
    } else if (tag === "img") {
      const src = safeUrl(attributes.src)
      if (!src) continue
      node.src = src
      if (attributes.alt) node.alt = decodeEntities(attributes.alt)
    }

    currentChildren().push(node)
    if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) stack.push({ tag, node })
  }

  return root
}

/** The text of the tree, with block ends turned into line breaks. */
export function planeHtmlToText(nodes: readonly PlaneHtmlNode[]): string {
  const parts: string[] = []
  const walk = (list: readonly PlaneHtmlNode[]) => {
    for (const node of list) {
      if (node.type === "text") {
        parts.push(node.text)
        continue
      }
      if (node.tag === "br") parts.push("\n")
      walk(node.children)
      if (["p", "div", "li", "h1", "h2", "h3", "h4", "blockquote", "pre"].includes(node.tag)) parts.push("\n")
    }
  }
  walk(nodes)
  return parts.join("").replace(/\n{3,}/gu, "\n\n").trim()
}
