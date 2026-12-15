import type { VercelRequest, VercelResponse } from "@vercel/node";
import { guardRepPost, sendError } from "../server/http.js";
import {
  isAllowedPlacesOp,
  buildPlacesUpstreamUrl,
  resolveFieldMask,
} from "../server/placesProxy.js";
import { tryConsumePlacesIp, tryConsumePlacesGlobal } from "../server/rateLimit.js";

// Thin server-side pass-through for Google Places API (New) search, reached via
// the /api/places/:op rewrite in vercel.json. Keeps GOOGLE_PLACES_KEY out of the
// browser / APK bundle. Restricted to searchText + searchNearby
// (server/placesProxy.ts isAllowedPlacesOp). Same origin allowlist + rep session
// bearer as the other endpoints (server/http.ts).

const UPSTREAM_TIMEOUT_MS = 10_000;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (
    !(await guardRepPost(req, res, {
      extraAllowHeaders: ["X-Goog-FieldMask"],
      rateLimit: tryConsumePlacesIp,
    }))
  ) {
    return;
  }
  if (!tryConsumePlacesGlobal()) {
    res.setHeader("Retry-After", "1");
    sendError(res, 429, "rate_limited");
    return;
  }

  const op = req.query.op;
  if (!isAllowedPlacesOp(op)) {
    sendError(res, 403, "op_not_allowed");
    return;
  }

  // Optional: with no key configured the client falls back to its free OpenStreetMap lookup.
  const apiKey = process.env.GOOGLE_PLACES_KEY;
  if (!apiKey) {
    sendError(res, 503, "places_not_configured");
    return;
  }

  const body = req.body;
  if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "invalid_body");
    return;
  }

  try {
    const upstreamRes = await fetch(buildPlacesUpstreamUrl(op), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": resolveFieldMask(req.headers["x-goog-fieldmask"]),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const retryAfter = upstreamRes.headers.get("Retry-After");
    if (retryAfter !== null) {
      res.setHeader("Retry-After", retryAfter);
    }

    const text = await upstreamRes.text();
    res.status(upstreamRes.status);
    if (text === "") {
      res.end();
      return;
    }
    try {
      res.json(JSON.parse(text));
    } catch {
      res.send(text);
    }
  } catch {
    sendError(res, 502, "upstream_unreachable");
  }
}
