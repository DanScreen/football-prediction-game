import type { NextAuthConfig } from "next-auth"
import { loadVerificationState } from "@/lib/emailVerification"

/**
 * How often a verified session is re-read against the database. A password
 * reset ends every web session within this long; the mobile app's access
 * token lasts 30 minutes and its refresh tokens are deleted at once.
 */
export const SESSION_RECHECK_MS = 5 * 60 * 1000

export const authConfig = {
  providers: [],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id as string
        token.isBot = (user as { isBot: boolean }).isBot
        token.isSiteAdmin = (user as { isSiteAdmin?: boolean }).isSiteAdmin ?? false
        token.hasVerifiedEmail = (user as { hasVerifiedEmail?: boolean }).hasVerifiedEmail ?? false
        token.pwd = (user as { pwd?: string }).pwd
        // authorize() has just read the user, so the first re-read can wait.
        token.pwdCheckedAt = Date.now()
      }
      // Until the claim is true, re-read it from the DB on every request. The
      // proxy re-issues the cookie with the result, so clicking the link on any
      // device lifts the gate here without signing in again — and sessions from
      // before verification existed (no claim at all) get checked too. Once
      // true, the password check below still runs every few minutes.
      //
      // A session minted under a different password (or for a user who no
      // longer exists) ends here. Unverified: otherwise someone who registered
      // a victim's email first would inherit "verified" when the victim resets
      // the password and thereby verifies the address. Verified: a reset is
      // how someone throws out whoever has their password, so it has to end
      // the sessions that person already holds. Returning null clears the
      // session cookie.
      const now = Date.now()
      const stale =
        typeof token.pwdCheckedAt !== "number" ||
        now - token.pwdCheckedAt >= SESSION_RECHECK_MS ||
        token.pwdCheckedAt > now
      if (token.id && (token.hasVerifiedEmail !== true || stale)) {
        const state = await loadVerificationState(token.id)
        if (state.pwd === null || !token.pwd || token.pwd !== state.pwd) return null
        token.hasVerifiedEmail = state.verified
        token.pwdCheckedAt = now
      }
      return token
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id
        session.user.isBot = token.isBot
        session.user.isSiteAdmin = token.isSiteAdmin ?? false
        session.user.hasVerifiedEmail = token.hasVerifiedEmail ?? false
      }
      return session
    },
  },
  pages: {
    signIn: "/login",
  },
} satisfies NextAuthConfig
