import type { VercelRequest, VercelResponse } from "@vercel/node";
import { appendLocationPoints } from "../server/pgWriteClient.js";
import { verifyIngestToken } from "../server/ingestToken.js";
import type { ApiErrorBody, IngestTracksResponse, TrackPoint } from "../server/types.js";

// POST /api/ingest-tracks: receives location batches from the native background-geolocation
// plugin's HTTP auto-sync. These come from native code (no WebView, no CORS), so auth is a signed,
// short-lived token (server/ingestToken.ts) minted by api/ingest-token.ts for a signed-in rep.
// The database write credential never leaves the server.
const DEFAULT_TZ = "America/New_York";
/** Upper bound on points per request, so a leaked token cannot be used to bloat the table. */
const MAX_POINTS_PER_BATCH = 2000;

interface TransistorsoftCoords {
  readonly latitude?: number;
  readonly longitude?: number;
}

interface TransistorsoftLocation {
  readonly coords?: TransistorsoftCoords;
  readonly timestamp?: string;
  readonly is_moving?: boolean;
  /** Heartbeat fixes carry `{ hb: true }`. */
  readonly extras?: { readonly hb?: unknown } | null;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (req.method === "GET") {
    handleStatus(req, res);
    return;
  }
  if (req.method !== "POST") {
    sendError(res, 405, "method_not_allowed");
    return;
  }

  if (!process.env.INGEST_SECRET) {
    sendError(res, 500, "missing_ingest_secret");
    return;
  }
  const provided = req.headers["x-ingest-secret"];
  // Signed, short-lived token minted by api/ingest-token.ts for a signed-in rep.
  if (typeof provided !== "string" || !verifyIngestToken(process.env.INGEST_SECRET, provided)) {
    sendError(res, 401, "unauthorized");
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") {
    sendError(res, 400, "invalid_request", "body must be a JSON object");
    return;
  }

  const locations = normalizeLocations(body["location"]);
  if (locations === null) {
    sendError(res, 400, "invalid_request", "body.location must be an object or array");
    return;
  }
  if (locations.length === 0) {
    res.status(200).json({ ok: true, appended: 0, dates: [] } satisfies IngestTracksResponse);
    return;
  }

  if (locations.length > MAX_POINTS_PER_BATCH) {
    sendError(res, 413, "too_large", `at most ${MAX_POINTS_PER_BATCH} points per request`);
    return;
  }

  const requestedTz = typeof body["tz"] === "string" && body["tz"] !== "" ? (body["tz"] as string) : DEFAULT_TZ;
  // An unknown zone makes Intl throw; fall back rather than 500 on caller-controlled input.
  const tz = isValidTimeZone(requestedTz) ? requestedTz : DEFAULT_TZ;

  const points: TrackPoint[] = [];
  for (const loc of locations) {
    const lat = loc.coords?.latitude;
    const lng = loc.coords?.longitude;
    const ts = loc.timestamp;
    if (
      typeof lat !== "number" || !Number.isFinite(lat) ||
      typeof lng !== "number" || !Number.isFinite(lng) ||
      typeof ts !== "string" || Number.isNaN(Date.parse(ts))
    ) {
      continue; // skip malformed entries rather than fail the whole batch
    }
    // Preserve the two provenance flags the client reads back: `moving` (arrival/departure
    // detection) and `hb` (heartbeat fix: proves tracking was alive while stationary; the
    // database excludes it from mileage).
    const point: TrackPoint = {
      lat,
      lng,
      ts,
      ...(typeof loc.is_moving === "boolean" ? { moving: loc.is_moving } : {}),
      ...(loc.extras?.hb === true ? { hb: true as const } : {}),
    };
    points.push(point);
  }
  if (points.length === 0) {
    sendError(res, 400, "invalid_request", "no valid points in batch");
    return;
  }

  const byDate = groupByLocalDate(points, tz);

  try {
    let appended = 0;
    for (const [date, datePoints] of byDate) {
      const row = await appendLocationPoints(date, datePoints);
      appended += Array.isArray(row.points) ? row.points.length : datePoints.length;
    }
    const response: IngestTracksResponse = {
      ok: true,
      appended,
      dates: [...byDate.keys()].sort(),
    };
    res.status(200).json(response);
  } catch (err) {
    // Log the cause server-side; do not echo database errors to the caller.
    console.error("ingest-tracks", err instanceof Error ? err.message : err);
    sendError(res, 502, "upstream_failed");
  }
}

/** Dev-only capabilities report — 404s in production so nothing is disclosed. */
function handleStatus(req: VercelRequest, res: VercelResponse): void {
  if (process.env.VERCEL_ENV === "production") {
    res.status(404).end();
    return;
  }
  res.status(200).json({
    ok: true,
    env: process.env.VERCEL_ENV ?? "local",
    secretConfigured: Boolean(process.env.INGEST_SECRET),
    dbConfigured: Boolean(process.env.SUPABASE_WRITE_PG_URL),
  });
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function normalizeLocations(raw: unknown): TransistorsoftLocation[] | null {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) return raw as TransistorsoftLocation[];
  if (typeof raw === "object") return [raw as TransistorsoftLocation];
  return null;
}

/** Buckets points by their local calendar date in `tz` (DST-aware). */
function groupByLocalDate(
  points: readonly TrackPoint[],
  tz: string,
): Map<string, TrackPoint[]> {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const byDate = new Map<string, TrackPoint[]>();
  for (const p of points) {
    const date = formatter.format(new Date(p.ts)); // en-CA formats as YYYY-MM-DD
    const bucket = byDate.get(date);
    if (bucket) bucket.push(p);
    else byDate.set(date, [p]);
  }
  return byDate;
}

function sendError(
  res: VercelResponse,
  status: number,
  error: string,
  detail?: string,
): void {
  const body: ApiErrorBody = detail !== undefined ? { error, detail } : { error };
  res.status(status).json(body);
}
