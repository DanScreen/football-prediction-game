import "next-auth"
import "next-auth/jwt"

declare module "next-auth" {
  interface Session {
    user: {
      id: string
      email: string
      name: string
      isBot: boolean
      isSiteAdmin: boolean
      hasVerifiedEmail: boolean
    }
  }
  interface User {
    isBot: boolean
    isSiteAdmin: boolean
    /** Absent on sessions minted before email verification existed. */
    hasVerifiedEmail?: boolean
    /** Fingerprint of the password hash the session was minted under. */
    pwd?: string
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string
    isBot: boolean
    isSiteAdmin: boolean
    /** Absent on sessions minted before email verification existed. */
    hasVerifiedEmail?: boolean
    pwd?: string
    /** When `pwd` was last compared with the database (ms since epoch). */
    pwdCheckedAt?: number
  }
}
