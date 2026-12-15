// Shared HTTP helpers for the API: CORS origin allowlist, error responses and the rep-session guard.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearerFrom, verifyRepSession } from "./verifyRepSession.js";
import type { ApiErrorBody } from "./types.js";

export const DEFAULT_ALLOWED_ORIGINS = [
  "https://prospects.example.com",
  "capacitor://localhost",
  "https://localhost",
  "http://localhost",
] as const;

/** ALLOWED_ORIGINS (comma-separated) when set and non-empty, else the defaults. */
export function allowedOrigins(): string[] {
  const fromEnv = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return fromEnv.length > 0 ? fromEnv : [...DEFAULT_ALLOWED_ORIGINS];
}

/** Best-effort client IP (first X-Forwarded-For hop) used as a rate-limit key. */
export function extractIp(req: VercelRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string") return fwd.split(",")[0]?.trim() ?? "unknown";
  if (Array.isArray(fwd)) return fwd[0]?.split(",")[0]?.trim() ?? "unknown";
  return req.socket?.remoteAddress ?? "unknown";
}

/** Sends a JSON error body `{ error, detail? }` with the given status. */
export function sendError(
  res: VercelResponse,
  status: number,
  error: string,
  detail?: string,
): void {
  const body: ApiErrorBody = detail !== undefined ? { error, detail } : { error };
  res.status(status).json(body);
}

export interface GuardOptions {
  /** Extra request headers (beyond Content-Type + Authorization) to allow in CORS. */
  readonly extraAllowHeaders?: readonly string[];
  /** Per-IP rate limiter; return false to reject with 429. */
  readonly rateLimit: (ip: string) => boolean;
}

/**
 * Shared front door for the signed-in-rep POST endpoints (rank, ask, extract, places).
 * CORS + origin allowlist + method + rate limit + rep session bearer.
 * Returns true when the request may proceed; otherwise the response is already sent.
 *
 * The native Capacitor app uses CapacitorHttp, which sends NO Origin header. A browser
 * can never omit Origin on a cross-origin POST, so admitting the empty-Origin case lets
 * the APK through without weakening the allowlist; the rep session bearer is the real gate.
 */
export async function guardRepPost(
  req: VercelRequest,
  res: VercelResponse,
  opts: GuardOptions,
): Promise<boolean> {
  const origin = req.headers.origin ?? "";
  const isAllowedOrigin = allowedOrigins().includes(origin);
  if (isAllowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      ["Content-Type", "Authorization", ...(opts.extraAllowHeaders ?? [])].join(", "),
    );
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return false;
  }
  if (req.method !== "POST") {
    sendError(res, 405, "method_not_allowed");
    return false;
  }
  if (!isAllowedOrigin && origin !== "") {
    sendError(res, 403, "origin_not_allowed", origin);
    return false;
  }
  if (!opts.rateLimit(extractIp(req))) {
    sendError(res, 429, "rate_limited");
    return false;
  }
  if (!(await verifyRepSession(bearerFrom(req.headers.authorization)))) {
    sendError(res, 401, "unauthorized");
    return false;
  }
  return true;
}
