import { describe, it, expect } from "vitest"
import { passwordFingerprint } from "./passwordFingerprint"

describe("passwordFingerprint", () => {
  it("is 16 hex chars and stable", () => {
    const fp = passwordFingerprint("$2a$12$abc")
    expect(fp).toMatch(/^[0-9a-f]{16}$/)
    expect(passwordFingerprint("$2a$12$abc")).toBe(fp)
  })
  it("differs for different hashes", () => {
    expect(passwordFingerprint("a")).not.toBe(passwordFingerprint("b"))
  })
})
