// Pure helpers for the Google Places API (New) pass-through proxy
// (api/places-proxy.ts, reached via the /api/places/:op rewrite in
// vercel.json). No I/O here — unit-tested in placesProxy.test.ts; the actual
// fetch to Google lives in the handler.
//
// The proxy exists so the Capacitor APK / browser bundle can use Places
// without shipping GOOGLE_PLACES_KEY. It is deliberately restricted to the two
// search ops the app uses — the allowlist below is the entire boundary for
// what upstream endpoints a caller can reach, so keep it narrow and explicit.

const PLACES_API_BASE = "https://places.googleapis.com/v1/places";

export const ALLOWED_PLACES_OPS = ["searchText", "searchNearby"] as const;
export type PlacesOp = (typeof ALLOWED_PLACES_OPS)[number];

/** Field mask applied when the caller does not send X-Goog-FieldMask. Matches
 * the mask the app's placeLookup.ts sends, so direct and proxied calls return
 * the same shape (and the same billing SKU). */
export const DEFAULT_PLACES_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.addressComponents,places.nationalPhoneNumber,places.websiteUri,places.primaryType,places.types,places.location,places.businessStatus,places.rating,places.userRatingCount";

/** True if `op` (the `?op=` query value) is one of the allowed Places ops. */
export function isAllowedPlacesOp(op: unknown): op is PlacesOp {
  return typeof op === "string" && (ALLOWED_PLACES_OPS as readonly string[]).includes(op);
}

/** Build the upstream Places URL for an already-allowlisted `op`. */
export function buildPlacesUpstreamUrl(op: PlacesOp): string {
  return `${PLACES_API_BASE}:${op}`;
}

// Google field masks are comma-separated dotted paths; anything else is
// rejected so a caller can't smuggle header junk upstream.
const FIELD_MASK_RE = /^[A-Za-z0-9_.*]+(,[A-Za-z0-9_.*]+)*$/;

/** Resolve the field mask to forward: the caller's X-Goog-FieldMask when it is
 * a well-formed mask, else the default. */
export function resolveFieldMask(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = (value ?? "").replace(/\s+/g, "");
  return trimmed !== "" && FIELD_MASK_RE.test(trimmed) ? trimmed : DEFAULT_PLACES_FIELD_MASK;
}
