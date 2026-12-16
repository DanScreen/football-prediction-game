import { describe, it, expect, vi, beforeEach } from "vitest"
import { authConfig } from "./auth.config"
import { loadVerificationState } from "@/lib/emailVerification"

vi.mock("@/lib/emailVerification", () => ({ loadVerificationState: vi.fn() }))

const load = vi.mocked(loadVerificationState)
const jwt = authConfig.callbacks.jwt as (args: { token: Record<string, unknown>; user?: unknown }) => Promise<unknown>

beforeEach(() => vi.clearAllMocks())

describe("jwt callback", () => {
  it("copies the password fingerprint on sign-in", async () => {
    load.mockResolvedValue({ verified: true, pwd: "abc" })
    const token = (await jwt({
      token: {},
      user: { id: "u1", isBot: false, isSiteAdmin: false, hasVerifiedEmail: true, pwd: "abc" },
    })) as { pwd?: string }
    expect(token.pwd).toBe("abc")
    expect(load).not.toHaveBeenCalled()
  })

  it("ends the session when the password fingerprint differs", async () => {
    load.mockResolvedValue({ verified: true, pwd: "new" })
    expect(await jwt({ token: { id: "u1", pwd: "old", hasVerifiedEmail: false } })).toBeNull()
  })

  it("ends the session when the token has no fingerprint", async () => {
    load.mockResolvedValue({ verified: true, pwd: "new" })
    expect(await jwt({ token: { id: "u1", hasVerifiedEmail: false } })).toBeNull()
  })

  it("ends the session when the user no longer exists", async () => {
    load.mockResolvedValue({ verified: false, pwd: null })
    expect(await jwt({ token: { id: "u1", pwd: "abc", hasVerifiedEmail: false } })).toBeNull()
  })

  it("keeps the session and refreshes the claim when the fingerprint matches", async () => {
    load.mockResolvedValue({ verified: true, pwd: "abc" })
    const token = (await jwt({ token: { id: "u1", pwd: "abc", hasVerifiedEmail: false } })) as {
      hasVerifiedEmail: boolean
    }
    expect(token.hasVerifiedEmail).toBe(true)
  })

  it("costs no DB read for an already-verified session", async () => {
    const token = await jwt({ token: { id: "u1", pwd: "abc", hasVerifiedEmail: true } })
    expect(token).not.toBeNull()
    expect(load).not.toHaveBeenCalled()
  })
})
