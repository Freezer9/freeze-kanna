import { describe, expect, test } from "bun:test"
import { cacheFreshness, describeError, PLANE_STALE_MS } from "./use-plane"

describe("cacheFreshness", () => {
  test("nothing cached, fresh inside the staleness window, stale at and after it", () => {
    const now = 10_000_000
    expect(cacheFreshness(undefined, now)).toBe("none")
    expect(cacheFreshness(now - 1, now)).toBe("fresh")
    expect(cacheFreshness(now - (PLANE_STALE_MS - 1), now)).toBe("fresh")
    expect(cacheFreshness(now - PLANE_STALE_MS, now)).toBe("stale")
  })
})

describe("describeError", () => {
  test("uses an Error's message and stringifies anything else", () => {
    expect(describeError(new Error("Plane is not configured"))).toBe("Plane is not configured")
    expect(describeError("boom")).toBe("boom")
  })
})
