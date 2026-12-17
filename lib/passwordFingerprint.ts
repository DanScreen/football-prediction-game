import { createHash } from "node:crypto"

/**
 * A short, non-reversible tag for a password hash. Stored in the session JWT so
 * a session minted under an old password can be told apart from one minted
 * after a reset.
 */
export function passwordFingerprint(hash: string): string {
  return createHash("sha256").update(hash).digest("hex").slice(0, 16)
}
