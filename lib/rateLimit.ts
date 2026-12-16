type Entry = { count: number; resetAt: number }

const buckets = new Map<string, Entry>()
const PRUNE_ABOVE = 10_000

/**
 * In-memory fixed-window limiter. Counts this attempt and returns true once the
 * key has gone over `limit` inside the current window. State is per server
 * instance and resets on deploy (see docs/decisions.md).
 */
export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  if (buckets.size > PRUNE_ABOVE) {
    for (const [k, e] of buckets) if (e.resetAt <= now) buckets.delete(k)
  }
  const entry = buckets.get(key)
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return false
  }
  entry.count += 1
  return entry.count > limit
}

/** Test helper: forget every counter. */
export function resetRateLimits(): void {
  buckets.clear()
}
