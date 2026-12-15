// HMAC-signed ingest tokens for the native location uploader.
//
// A static client-side secret would be readable by anyone who fetches the bundle, so
// INGEST_SECRET never leaves the server: it only signs and verifies short-lived tokens minted
// per authenticated rep session (see api/ingest-token.ts).
//
// TTL is 24h rather than minutes: the native auto-sync uploader configures its headers once and
// keeps posting batches from native code while the WebView is backgrounded, so a short TTL
// would 401 those uploads until the app is next foregrounded. The client re-mints daily.
import { createHmac, timingSafeEqual } from "node:crypto";

export const INGEST_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function hmac(secret: string, expiresAt: number): string {
  return createHmac("sha256", secret).update(String(expiresAt)).digest("hex");
}

/** Mint a token good until `expiresAt` (epoch ms), signed with `secret`. */
export function signIngestToken(secret: string, expiresAt: number): string {
  return `${expiresAt}.${hmac(secret, expiresAt)}`;
}

/** Verify a token's signature and expiry against `secret`. */
export function verifyIngestToken(secret: string | undefined, token: string | undefined): boolean {
  if (!secret || !token) return false;
  const dot = token.indexOf(".");
  if (dot < 0) return false;
  const expiresRaw = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = hmac(secret, expiresAt);
  const a = Buffer.from(mac, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
