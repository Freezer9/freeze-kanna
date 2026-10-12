import { describe, expect, test } from "bun:test"
import { describePlaneConnection, planeAddressPatch } from "./plane"

const project = (archived: boolean) => ({ id: "p", identifier: "P", name: "P", description: "", emoji: null, archived })

describe("describePlaneConnection", () => {
  test("counts the projects Plane answered with, leaving out archived ones", () => {
    expect(describePlaneConnection({ projects: [project(false), project(false), project(true)] })).toBe("Connected: 2 projects")
    expect(describePlaneConnection({ projects: [project(false)] })).toBe("Connected: 1 project")
    expect(describePlaneConnection({ projects: [] })).toBe("Connected: 0 projects")
  })
})

describe("planeAddressPatch", () => {
  const saved = { baseUrl: "https://plane.example.com", workspace: "acme" }

  test("sends nothing when neither field changed, even with stray spaces", () => {
    expect(planeAddressPatch({ baseUrl: " https://plane.example.com ", workspace: "acme " }, saved)).toBeNull()
  })

  test("sends only the field that changed", () => {
    expect(planeAddressPatch({ baseUrl: "https://other.example.com", workspace: "acme" }, saved)).toEqual({ planeBaseUrl: "https://other.example.com" })
    expect(planeAddressPatch({ baseUrl: saved.baseUrl, workspace: "beta" }, saved)).toEqual({ planeWorkspace: "beta" })
  })

  test("an emptied field is sent empty, which resets it to the default", () => {
    expect(planeAddressPatch({ baseUrl: "  ", workspace: "acme" }, saved)).toEqual({ planeBaseUrl: "" })
  })
})
