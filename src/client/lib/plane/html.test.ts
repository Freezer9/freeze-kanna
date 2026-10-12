import { describe, expect, test } from "bun:test"
import { parsePlaneHtml, planeHtmlToText, safeUrl, type PlaneHtmlNode } from "./html"

/** Every tag and attribute that survives, as one string, so a test can assert nothing dangerous is in it. */
function dump(nodes: readonly PlaneHtmlNode[]): string {
  return nodes.map((node) => {
    if (node.type === "text") return `"${node.text}"`
    const attributes = [node.href ? `href=${node.href}` : "", node.src ? `src=${node.src}` : "", node.alt ? `alt=${node.alt}` : ""].filter(Boolean).join(" ")
    return `<${node.tag}${attributes ? ` ${attributes}` : ""}>${dump(node.children)}</${node.tag}>`
  }).join("")
}

describe("parsePlaneHtml: what stays", () => {
  test("keeps the formatting Plane produces", () => {
    const tree = parsePlaneHtml("<h2>Plan</h2><p>Do <strong>this</strong> and <em>that</em>, <code>x = 1</code>.</p><ul><li>one</li><li>two</li></ul>")
    expect(dump(tree)).toBe("<h2>\"Plan\"</h2><p>\"Do \"<strong>\"this\"</strong>\" and \"<em>\"that\"</em>\", \"<code>\"x = 1\"</code>\".\"</p><ul><li>\"one\"</li><li>\"two\"</li></ul>")
  })

  test("renames b, i, del and the small headings", () => {
    expect(dump(parsePlaneHtml("<b>a</b><i>b</i><del>c</del><h5>d</h5>"))).toBe("<strong>\"a\"</strong><em>\"b\"</em><s>\"c\"</s><h4>\"d\"</h4>")
  })

  test("keeps http and https links and images, and nothing else on them", () => {
    const tree = parsePlaneHtml("<a href=\"https://example.com/a?b=1&amp;c=2\" onclick=\"x()\" style=\"color:red\" class=\"k\">go</a><img src=\"http://example.com/p.png\" alt=\"pic\" onerror=\"x()\" width=\"9\">")
    expect(dump(tree)).toBe("<a href=https://example.com/a?b=1&c=2>\"go\"</a><img src=http://example.com/p.png alt=pic></img>")
  })

  test("decodes entities once, so an escaped tag stays text", () => {
    const tree = parsePlaneHtml("<p>1 &lt; 2 &amp;&amp; &lt;script&gt;alert(1)&lt;/script&gt; &#65;&#x42; &nbsp;</p>")
    expect(tree).toEqual([{ type: "el", tag: "p", children: [{ type: "text", text: "1 < 2 && <script>alert(1)</script> AB " + String.fromCharCode(0xa0) + "" }] }])
  })

  test("handles void tags and self-closing forms", () => {
    expect(dump(parsePlaneHtml("a<br>b<br/>c<hr>d"))).toBe("\"a\"<br></br>\"b\"<br></br>\"c\"<hr></hr>\"d\"")
  })

  test("an unclosed element is closed by the end, and a stray close tag is ignored", () => {
    expect(dump(parsePlaneHtml("<p>one<strong>two</p></em>three"))).toBe("<p>\"one\"<strong>\"two\"</strong></p>\"three\"")
  })

  test("a block ends an open paragraph instead of nesting in it", () => {
    expect(dump(parsePlaneHtml("<p>a<ul><li>b</li></ul>"))).toBe("<p>\"a\"</p><ul><li>\"b\"</li></ul>")
    expect(dump(parsePlaneHtml("<p>a<p>b"))).toBe("<p>\"a\"</p><p>\"b\"</p>")
  })

  test("unknown tags are unwrapped and keep their text", () => {
    expect(dump(parsePlaneHtml("<custom-tag>hello</custom-tag><font color=red>world</font><span class=x>!</span>"))).toBe("\"helloworld!\"")
  })

  test("a lone < is text", () => {
    expect(dump(parsePlaneHtml("a < b and c<"))).toBe("\"a < b and c<\"")
  })
})

describe("parsePlaneHtml: what never gets through", () => {
  const cases: Array<[string, string]> = [
    ["a script and its content", "before<script>alert(1)</script>after"],
    ["a script with attributes and odd case", "x<ScRiPt src=//evil.test/x.js>alert(1)</sCrIpT>y"],
    ["a style block", "x<style>body{background:url(javascript:alert(1))}</style>y"],
    ["an iframe", "x<iframe src=\"https://evil.test\">fallback</iframe>y"],
    ["an svg with a handler", "x<svg onload=alert(1)><circle/></svg>y"],
    ["a form and a button", "x<form action=https://evil.test><button>go</button></form>y"],
    ["an object and an embed", "x<object data=x></object><embed src=x>y"],
    ["a nested script inside a dropped element", "x<template><script>a</script></template>y"],
  ]
  for (const [name, html] of cases) {
    test(`drops ${name}`, () => {
      const out = dump(parsePlaneHtml(html))
      expect(out).not.toContain("alert")
      expect(out).not.toContain("evil.test")
      expect(out).not.toContain("script")
      expect(out).not.toContain("javascript")
    })
  }

  test("a script's content does not come back after its closing tag", () => {
    expect(planeHtmlToText(parsePlaneHtml("before<script>alert(1)</script>after"))).toBe("beforeafter")
  })

  test("never carries an event handler or style, whatever the tag", () => {
    const out = dump(parsePlaneHtml("<p onclick=\"x()\" style=\"x\" id=a>hi</p><a href=\"https://a.test\" onmouseover=\"x()\">l</a><img src=\"https://a.test/i.png\" onerror=\"x()\">"))
    expect(out).not.toMatch(/on[a-z]+=/u)
    expect(out).not.toContain("style")
    expect(out).not.toContain("id=")
  })

  test("rejects javascript:, data:, vbscript: and obfuscated forms in links", () => {
    const bad = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "jav&#x61;script:alert(1)",
      "&#106;avascript:alert(1)",
      "&#0000106avascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "vbscript:msgbox(1)",
      "//evil.test/x",
      "/relative/path",
      "mailto:a@b.test",
      "ftp://a.test/x",
      "https:///",
    ]
    for (const href of bad) {
      const out = dump(parsePlaneHtml(`<a href="${href}">link text</a>`))
      expect(out).toBe("\"link text\"")
    }
  })

  test("rejects non-http image sources and drops the image", () => {
    for (const src of ["javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zz4=", "/api/assets/v2/static/x/", "jav&#x61;script:alert(1)"]) {
      expect(dump(parsePlaneHtml(`<p>a<img src="${src}">b</p>`))).toBe("<p>\"ab\"</p>")
    }
  })

  test("a quote or angle bracket in an attribute value cannot break out into a new tag", () => {
    const tree = parsePlaneHtml("<a href=\"https://a.test/x\" title=\"><script>alert(1)</script>\">t</a>")
    expect(dump(tree)).not.toContain("script")
    expect(dump(tree)).not.toContain("alert")
  })

  test("comments and conditional comments vanish", () => {
    expect(dump(parsePlaneHtml("a<!-- <script>alert(1)</script> -->b"))).toBe("\"ab\"")
  })

  test("caps the nesting depth and the input size", () => {
    const deep = parsePlaneHtml(`${"<blockquote>".repeat(200)}deep${"</blockquote>".repeat(200)}`)
    let depth = 0
    let node: PlaneHtmlNode | undefined = deep[0]
    while (node && node.type === "el") {
      depth += 1
      node = node.children[0]
    }
    expect(depth).toBeLessThanOrEqual(20)
    expect(planeHtmlToText(parsePlaneHtml("x".repeat(300_000))).length).toBeLessThanOrEqual(200_000)
  })
})

describe("safeUrl", () => {
  test("returns the cleaned absolute http(s) URL or null", () => {
    // Spaces are dropped as a browser's URL parser drops them in a scheme, so what is returned is what would be opened.
    expect(safeUrl("https://example.com/a b")).toBe("https://example.com/ab")
    expect(safeUrl("https://")).toBeNull()
    expect(safeUrl("https:///path")).toBeNull()
    expect(safeUrl("  https://example.com/x ")).toBe("https://example.com/x")
    expect(safeUrl("HTTP://example.com")).toBe("HTTP://example.com")
    expect(safeUrl(undefined)).toBeNull()
    expect(safeUrl("")).toBeNull()
  })
})

describe("planeHtmlToText", () => {
  test("turns blocks and breaks into lines", () => {
    expect(planeHtmlToText(parsePlaneHtml("<p>one</p><p>two<br>three</p><ul><li>a</li><li>b</li></ul>"))).toBe("one\ntwo\nthree\na\nb")
  })
})
