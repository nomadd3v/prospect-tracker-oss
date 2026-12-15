// POST /api/fab: relays the in-app bug-report button to an external mailbox, keeping its key server-side.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { guardRepPost, sendError } from "../server/http.js";
import { tryConsume } from "../server/rateLimit.js";
import { MAX_BODY_BYTES, readFabEnv, relayFeatures, relayReport } from "../server/fab.js";

// Signed-in-rep bug-report relay (the mailbox itself decides which installs are enabled). Same front door as the other rep endpoints
// (origin allowlist, rate limit, rep session bearer). POST { op: "features", install, hint? }
// or { op: "report", install, envelope }. Env: FAB_MAILBOX_URL,
// FAB_MAILBOX_PUBLISHABLE_KEY, FAB_MAILBOX_KEY; with any missing, features
// answer { enabled: false } and reports are refused (503 fab_not_configured).
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await guardRepPost(req, res, { rateLimit: tryConsume }))) return;

  const body: unknown = typeof req.body === "string" ? safeJson(req.body) : req.body;
  if (typeof body !== "object" || body === null) {
    sendError(res, 400, "invalid_request", "body must be a JSON object");
    return;
  }
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > MAX_BODY_BYTES || JSON.stringify(body).length > MAX_BODY_BYTES) {
    res.status(413).json({ ok: false, error: "too_large" });
    return;
  }
  const b = body as Record<string, unknown>;
  const env = readFabEnv();
  if (b.op === "features") {
    const out = await relayFeatures(env, b.install, b.hint);
    res.status(out.status).json(out.body);
    return;
  }
  if (b.op === "report") {
    const out = await relayReport(env, b.install, b.envelope);
    res.status(out.status).json(out.body);
    return;
  }
  sendError(res, 400, "invalid_request", 'op must be "features" or "report"');
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}
