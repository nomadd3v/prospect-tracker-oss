// Tiny in-memory token bucket keyed by IP. Fine for single-user / small-team
// use. Lives in process memory so each cold start resets — acceptable for
// personal rate-limiting but not a security boundary.

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const CAPACITY = 10;
const REFILL_PER_MS = 10 / 60_000;
const buckets = new Map<string, Bucket>();

/** Takes one token from the caller's generic bucket (10/min); false when exhausted. */
export function tryConsume(ip: string): boolean {
  const now = Date.now();
  const existing = buckets.get(ip) ?? { tokens: CAPACITY, updatedAt: now };
  const elapsed = now - existing.updatedAt;
  const refilled = Math.min(CAPACITY, existing.tokens + elapsed * REFILL_PER_MS);
  if (refilled < 1) {
    buckets.set(ip, { tokens: refilled, updatedAt: now });
    return false;
  }
  buckets.set(ip, { tokens: refilled - 1, updatedAt: now });
  return true;
}

// Places proxy: per-IP bucket (60/min, looser than the generic 10/min because a
// rep doing nearby lookups bursts) plus one global bucket so a runaway client
// can't drain the Google Places budget across the whole team.
const PLACES_IP_CAPACITY = 60;
const PLACES_IP_REFILL_PER_MS = 60 / 60_000;
const placesIpBuckets = new Map<string, Bucket>();

/** Per-IP bucket for Places lookups (60/min). */
export function tryConsumePlacesIp(ip: string): boolean {
  const now = Date.now();
  const existing = placesIpBuckets.get(ip) ?? { tokens: PLACES_IP_CAPACITY, updatedAt: now };
  const elapsed = now - existing.updatedAt;
  const refilled = Math.min(PLACES_IP_CAPACITY, existing.tokens + elapsed * PLACES_IP_REFILL_PER_MS);
  if (refilled < 1) {
    placesIpBuckets.set(ip, { tokens: refilled, updatedAt: now });
    return false;
  }
  placesIpBuckets.set(ip, { tokens: refilled - 1, updatedAt: now });
  return true;
}

const PLACES_GLOBAL_CAPACITY = 300;
const PLACES_GLOBAL_REFILL_PER_MS = 300 / 60_000;
let placesGlobalBucket: Bucket = { tokens: PLACES_GLOBAL_CAPACITY, updatedAt: Date.now() };

/** Shared bucket across all callers (300/min) protecting the Places budget. */
export function tryConsumePlacesGlobal(): boolean {
  const now = Date.now();
  const elapsed = now - placesGlobalBucket.updatedAt;
  const refilled = Math.min(
    PLACES_GLOBAL_CAPACITY,
    placesGlobalBucket.tokens + elapsed * PLACES_GLOBAL_REFILL_PER_MS,
  );
  if (refilled < 1) {
    placesGlobalBucket = { tokens: refilled, updatedAt: now };
    return false;
  }
  placesGlobalBucket = { tokens: refilled - 1, updatedAt: now };
  return true;
}
