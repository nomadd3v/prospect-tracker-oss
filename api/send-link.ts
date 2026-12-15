// POST /api/send-link: emails a one-time sign-in link, only to addresses registered as reps.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { allowedOrigins, extractIp, sendError } from "../server/http.js";
import { tryConsume } from "../server/rateLimit.js";
import { buildMessage, generateLink, isRepEmail, normalizeEmail, readEnv, safeRedirect, sendGmail } from "../server/sendLink.js";

// Request: POST { email, redirectTo? } → always { ok: true } for a well-formed email, so
// callers can't probe which addresses are reps. Mail goes only to rep emails.
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = req.headers.origin ?? "";
  const okOrigin = allowedOrigins().includes(origin);
  if (okOrigin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  if (req.method !== "POST") { sendError(res, 405, "method_not_allowed"); return; }
  if (!okOrigin && origin !== "") { sendError(res, 403, "origin_not_allowed", origin); return; }
  if (!tryConsume(`send-link:${extractIp(req)}`)) { sendError(res, 429, "rate_limited"); return; }

  const body = (typeof req.body === "string" ? safeJson(req.body) : req.body) as Record<string, unknown> | null;
  const email = normalizeEmail(body?.email);
  if (!email) { sendError(res, 400, "invalid_email"); return; }
  const env = readEnv();
  if (!env) { sendError(res, 503, "mail_not_configured"); return; }

  try {
    if (await isRepEmail(env, email)) {
      const link = await generateLink(env, email, safeRedirect(body?.redirectTo));
      if (link) await sendGmail(env, buildMessage(email, link));
    }
  } catch (e) {
    console.error("send-link", e instanceof Error ? e.message : e);
    sendError(res, 502, "send_failed");
    return;
  }
  res.status(200).json({ ok: true });
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}
