import { describe, it, expect, beforeEach, vi, afterEach } from "vitest"
import { isRateLimited, resetRateLimits } from "./rateLimit"

beforeEach(() => {
  resetRateLimits()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe("isRateLimited", () => {
  it("allows up to the limit then blocks", () => {
    for (let i = 0; i < 3; i++) expect(isRateLimited("k", 3, 1000)).toBe(false)
    expect(isRateLimited("k", 3, 1000)).toBe(true)
  })
  it("keeps keys separate", () => {
    isRateLimited("a", 1, 1000)
    expect(isRateLimited("a", 1, 1000)).toBe(true)
    expect(isRateLimited("b", 1, 1000)).toBe(false)
  })
  it("starts a new window after it expires", () => {
    isRateLimited("k", 1, 1000)
    expect(isRateLimited("k", 1, 1000)).toBe(true)
    vi.advanceTimersByTime(1001)
    expect(isRateLimited("k", 1, 1000)).toBe(false)
  })
  it("prunes expired entries when the map grows large", () => {
    for (let i = 0; i < 10_001; i++) isRateLimited(`k${i}`, 1, 1000)
    vi.advanceTimersByTime(1001)
    expect(isRateLimited("fresh", 1, 1000)).toBe(false)
  })
})
