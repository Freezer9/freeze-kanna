import { describe, expect, test } from "bun:test"
import {
  artifactDirOf,
  artifactsUrl,
  artifactZipName,
  describeArtifactFolder,
  describeHiddenArtifacts,
  formatArtifactSize,
  parentArtifactDir,
  type CoworkArtifactEntry,
} from "./artifacts"

function folder(overrides: Partial<CoworkArtifactEntry>): CoworkArtifactEntry {
  return { kind: "folder", name: "site", path: "artifacts/site", size: 0, modifiedAt: 0, ...overrides }
}

describe("formatArtifactSize", () => {
  test("scales from bytes to megabytes", () => {
    expect(formatArtifactSize(0)).toBe("0 B")
    expect(formatArtifactSize(1023)).toBe("1023 B")
    expect(formatArtifactSize(1536)).toBe("1.5 KB")
    expect(formatArtifactSize(20 * 1024)).toBe("20 KB")
    expect(formatArtifactSize(3 * 1024 * 1024)).toBe("3.0 MB")
  })
})

describe("artifact folders", () => {
  test("an entry's path becomes the folder below artifacts/", () => {
    expect(artifactDirOf("artifacts/site")).toBe("site")
    expect(artifactDirOf("artifacts/q3/charts")).toBe("q3/charts")
  })

  test("goes up one level, ending at the top", () => {
    expect(parentArtifactDir("q3/charts")).toBe("q3")
    expect(parentArtifactDir("q3")).toBe("")
    expect(parentArtifactDir("")).toBe("")
  })

  test("builds the listing and zip urls, encoding the folder and leaving the top bare", () => {
    expect(artifactsUrl("p 1", "")).toBe("/api/coworks/p%201/artifacts")
    expect(artifactsUrl("p", "q3/my charts")).toBe("/api/coworks/p/artifacts?dir=q3%2Fmy%20charts")
    expect(artifactsUrl("p", "site", true)).toBe("/api/coworks/p/artifacts.zip?dir=site")
    expect(artifactsUrl("p", "", true)).toBe("/api/coworks/p/artifacts.zip")
  })
})

describe("artifactZipName", () => {
  test("is the folder's own name, or artifacts for the top", () => {
    expect(artifactZipName("site")).toBe("site.zip")
    expect(artifactZipName("q3/charts")).toBe("charts.zip")
    expect(artifactZipName("")).toBe("artifacts.zip")
  })
})

describe("describeArtifactFolder", () => {
  test("says how many files and how big, or that it is empty", () => {
    expect(describeArtifactFolder(folder({ fileCount: 12, size: 3 * 1024 * 1024 }))).toBe("12 files · 3.0 MB")
    expect(describeArtifactFolder(folder({ fileCount: 1, size: 20 }))).toBe("1 file · 20 B")
    expect(describeArtifactFolder(folder({ fileCount: 0 }))).toBe("Empty")
  })

  test("marks a count the server stopped at as a floor", () => {
    expect(describeArtifactFolder(folder({ fileCount: 2_000, size: 5 * 1024 * 1024, more: true }))).toBe("2000+ files · 5.0 MB+")
  })
})

describe("describeHiddenArtifacts", () => {
  test("names what was left out, or nothing", () => {
    expect(describeHiddenArtifacts(["node_modules", "dist"])).toBe("node_modules, dist hidden")
    expect(describeHiddenArtifacts([])).toBeNull()
  })
})
