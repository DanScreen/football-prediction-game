import { describe, it, expect, vi, beforeEach } from "vitest"
import { authConfig, SESSION_RECHECK_MS } from "./auth.config"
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

  it("costs no DB read for a verified session checked recently", async () => {
    const token = await jwt({
      token: { id: "u1", pwd: "abc", hasVerifiedEmail: true, pwdCheckedAt: Date.now() - 1000 },
    })
    expect(token).not.toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  it("stamps the check time on sign-in", async () => {
    const token = (await jwt({
      token: {},
      user: { id: "u1", isBot: false, isSiteAdmin: false, hasVerifiedEmail: true, pwd: "abc" },
    })) as { pwdCheckedAt?: number }
    expect(typeof token.pwdCheckedAt).toBe("number")
  })

  it("ends a verified session once the password has been reset", async () => {
    load.mockResolvedValue({ verified: true, pwd: "new" })
    const old = Date.now() - SESSION_RECHECK_MS - 1
    expect(await jwt({ token: { id: "u1", pwd: "old", hasVerifiedEmail: true, pwdCheckedAt: old } })).toBeNull()
  })

  it("re-checks a verified session with no check time (minted before the re-check)", async () => {
    load.mockResolvedValue({ verified: true, pwd: "new" })
    expect(await jwt({ token: { id: "u1", pwd: "old", hasVerifiedEmail: true } })).toBeNull()
  })

  it("re-checks a check time from the future rather than trusting it", async () => {
    load.mockResolvedValue({ verified: true, pwd: "new" })
    const future = Date.now() + 60 * 60 * 1000
    expect(await jwt({ token: { id: "u1", pwd: "old", hasVerifiedEmail: true, pwdCheckedAt: future } })).toBeNull()
  })

  it("keeps a verified session whose password is unchanged and restamps it", async () => {
    load.mockResolvedValue({ verified: true, pwd: "abc" })
    const old = Date.now() - SESSION_RECHECK_MS - 1
    const token = (await jwt({
      token: { id: "u1", pwd: "abc", hasVerifiedEmail: true, pwdCheckedAt: old },
    })) as { hasVerifiedEmail: boolean; pwdCheckedAt: number }
    expect(token.hasVerifiedEmail).toBe(true)
    expect(token.pwdCheckedAt).toBeGreaterThan(old)
    expect(load).toHaveBeenCalledTimes(1)
  })
})
