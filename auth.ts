import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import bcrypt from "bcryptjs"
import { prisma } from "@/lib/prisma"
import { touchLastSeen } from "@/lib/lastSeen"
import { isRateLimited } from "@/lib/rateLimit"
import { passwordFingerprint } from "@/lib/passwordFingerprint"
import { authConfig } from "./auth.config"

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null

        if (isRateLimited(`login:${String(credentials.email).toLowerCase()}`, 10, 15 * 60 * 1000)) {
          return null
        }

        const user = await prisma.user.findUnique({
          where: { email: String(credentials.email) },
        })
        if (!user) return null

        const valid = await bcrypt.compare(String(credentials.password), user.passwordHash)
        if (!valid) return null

        // Lazily sync host status against SITE_ADMIN_EMAILS so grants and
        // revocations both take effect at next login. Only a verified email can
        // be host, so nobody gains it by registering an admin address first.
        const adminEmails = (process.env.SITE_ADMIN_EMAILS ?? "")
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
        const shouldBeAdmin = adminEmails.includes(user.email.toLowerCase()) && !!user.emailVerifiedAt
        let isSiteAdmin = user.isSiteAdmin
        if (shouldBeAdmin !== user.isSiteAdmin) {
          await prisma.user.update({
            where: { id: user.id },
            data: { isSiteAdmin: shouldBeAdmin },
          })
          isSiteAdmin = shouldBeAdmin
        }

        await touchLastSeen(user.id)

        return {
          id: user.id,
          email: user.email,
          name: user.displayName,
          isBot: user.isBot,
          isSiteAdmin,
          hasVerifiedEmail: !!user.emailVerifiedAt,
          pwd: passwordFingerprint(user.passwordHash),
        }
      },
    }),
  ],
})
