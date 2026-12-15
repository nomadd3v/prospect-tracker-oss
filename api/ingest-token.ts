// POST /api/ingest-token: mints a short-lived signed token for the native location uploader,
// for signed-in reps only.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { verifyRepSession, bearerFrom } from "../server/verifyRepSession.js";
import { signIngestToken, INGEST_TOKEN_TTL_MS } from "../server/ingestToken.js";
import { extractIp } from "../server/http.js";
import { tryConsume } from "../server/rateLimit.js";

function sendError(res: VercelResponse, status: number, error: string): void {
  res.status(status).json({ error });
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    sendError(res, 405, "method_not_allowed");
    return;
  }
  if (!(await verifyRepSession(bearerFrom(req.headers.authorization)))) {
    sendError(res, 401, "unauthorized");
    return;
  }
  if (!tryConsume(`ingest-token:${extractIp(req)}`)) {
    sendError(res, 429, "rate_limited");
    return;
  }
  const secret = process.env.INGEST_SECRET;
  if (!secret) {
    sendError(res, 500, "missing_ingest_secret");
    return;
  }
  const expiresAt = Date.now() + INGEST_TOKEN_TTL_MS;
  res.status(200).json({ token: signIngestToken(secret, expiresAt), expiresAt });
}
