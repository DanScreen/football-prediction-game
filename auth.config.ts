import type { NextAuthConfig } from "next-auth"
import { loadVerificationState } from "@/lib/emailVerification"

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
      }
      // Until the claim is true, re-read it from the DB on every request. The
      // proxy re-issues the cookie with the result, so clicking the link on any
      // device lifts the gate here without signing in again — and sessions from
      // before verification existed (no claim at all) get checked too. Once
      // true it sticks, so verified users cost nothing.
      if (token.hasVerifiedEmail !== true && token.id) {
        // A session minted under a different password (or for a user who no
        // longer exists) ends here: otherwise someone who registered a victim's
        // email first would inherit "verified" when the victim resets the
        // password and thereby verifies the address. Returning null clears
        // the session cookie.
        const state = await loadVerificationState(token.id)
        if (state.pwd === null || !token.pwd || token.pwd !== state.pwd) return null
        token.hasVerifiedEmail = state.verified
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
