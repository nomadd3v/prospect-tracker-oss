// Pure parsing / mapping / grouping for the native autoSync ingest endpoint
// (ADR-014). No I/O here — these functions are unit-tested in ingestTracks.test.ts;
// the actual DB write lives in pgWriteClient.ts.
//
// transistorsoft `autoSync` POSTs `{ location: <obj> | <obj[]> }` (httpRootProperty
// default "location"); each location carries `coords.{latitude,longitude}` +
// `timestamp`. We also accept a pre-flattened `{lat,lng,ts}` in case a
// `locationTemplate` is configured. Bad points are dropped, never fail the batch.

export interface IngestPoint {
  readonly lat: number;
  readonly lng: number;
  readonly ts: string; // normalized ISO-8601 UTC
  /** transistorsoft is_moving at capture (arrival/departure). */
  readonly moving?: boolean;
  /** Heartbeat fix — proves tracking was alive while stationary; not counted toward miles. */
  readonly hb?: true;
}

interface RawCoords {
  latitude?: unknown;
  longitude?: unknown;
}
interface RawLocation {
  coords?: RawCoords;
  timestamp?: unknown;
  lat?: unknown;
  lng?: unknown;
  ts?: unknown;
  is_moving?: unknown;
  moving?: unknown;
  hb?: unknown;
  extras?: { hb?: unknown } | null;
}

// The field is in the Carolinas (Eastern). The date-row key is the CLIENT's LOCAL
// date (flushToSupabase → localDateStr), so the endpoint must bucket UTC timestamps
// into local dates in the SAME tz or the two upload paths split one drive across
// adjacent date rows. Overridable per-request (body.tz) or via env (TRACK_TZ).
export const DEFAULT_FIELD_TZ = "America/New_York";

function asNumber(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}
function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** Extract the raw location objects from a transistorsoft autoSync body. */
export function parseLocations(body: unknown): RawLocation[] {
  if (Array.isArray(body)) return body as RawLocation[];
  if (!body || typeof body !== "object") return [];
  const root = body as Record<string, unknown>;
  const loc = root.location ?? root.locations;
  if (Array.isArray(loc)) return loc as RawLocation[];
  if (loc && typeof loc === "object") return [loc as RawLocation];
  // No wrapper key: treat the body as a single location ONLY if it looks like one
  // (a bare {} must not be coerced into a phantom point).
  if ("coords" in root || "lat" in root || "ts" in root || "timestamp" in root) {
    return [root as RawLocation];
  }
  return [];
}

/** Map one raw location → a validated IngestPoint, or null if unusable. */
export function toIngestPoint(raw: RawLocation): IngestPoint | null {
  if (!raw || typeof raw !== "object") return null;
  const lat = asNumber(raw.coords?.latitude ?? raw.lat);
  const lng = asNumber(raw.coords?.longitude ?? raw.lng);
  const tsRaw = asString(raw.timestamp ?? raw.ts);
  if (lat === null || lng === null || tsRaw === null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const parsed = Date.parse(tsRaw);
  if (Number.isNaN(parsed)) return null;
  const moving = typeof raw.is_moving === "boolean" ? raw.is_moving : typeof raw.moving === "boolean" ? raw.moving : undefined;
  const hb = raw.extras?.hb === true || raw.hb === true;
  return {
    lat,
    lng,
    ts: new Date(parsed).toISOString(),
    ...(moving !== undefined ? { moving } : {}),
    ...(hb ? { hb: true as const } : {}),
  };
}

/** Parse + map + drop-invalid in one step. */
export function mapPoints(body: unknown): IngestPoint[] {
  const out: IngestPoint[] = [];
  for (const raw of parseLocations(body)) {
    const p = toIngestPoint(raw);
    if (p !== null) out.push(p);
  }
  return out;
}

/**
 * Local date (YYYY-MM-DD) of a UTC ts in the given IANA tz. Mirrors the client's
 * localDateStr() so both upload paths land on the SAME date row. en-CA formats as
 * YYYY-MM-DD.
 */
export function localDateOf(ts: string, tz: string = DEFAULT_FIELD_TZ): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

/** Bucket points by their local date in `tz`. */
export function groupByLocalDate(
  points: readonly IngestPoint[],
  tz: string = DEFAULT_FIELD_TZ,
): Map<string, IngestPoint[]> {
  const out = new Map<string, IngestPoint[]>();
  for (const p of points) {
    const d = localDateOf(p.ts, tz);
    const arr = out.get(d);
    if (arr) arr.push(p);
    else out.set(d, [p]);
  }
  return out;
}

/**
 * Shared-secret auth. Both the header and the configured secret must be present
 * and equal (length-safe compare). A missing/empty configured secret denies — the
 * endpoint must not run open if INGEST_SHARED_SECRET is unset.
 */
export function isAuthorized(
  headerSecret: string | undefined,
  expected: string | undefined,
): boolean {
  if (!expected || !headerSecret) return false;
  if (headerSecret.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= headerSecret.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
