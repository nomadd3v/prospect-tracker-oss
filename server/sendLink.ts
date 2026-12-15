// Branded "sign in" email for BuildBridge Prospects. Replaces Supabase's
// shared auth mailer on this project (its template belongs to another app).
// Only emails on a bb_prospect.reps row ever get mail, so the endpoint can't
// be used as a relay; callers always get the same reply either way.

// Deployment values come from the environment; the defaults are placeholders.
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? "https://prospects.example.com";
const NATIVE_REDIRECT = "agency.buildbridge.prospects://callback";
const FROM = process.env.MAIL_FROM ?? "Prospects <noreply@example.com>";

/** Allowed post-sign-in destinations; anything else falls back to the web app. */
export function safeRedirect(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return `${WEB_ORIGIN}/`;
  if (raw === NATIVE_REDIRECT) return raw;
  try {
    const u = new URL(raw);
    if (u.origin === WEB_ORIGIN) return `${WEB_ORIGIN}${u.pathname}`;
    if (u.protocol === "http:" && u.hostname === "localhost") return `${u.origin}${u.pathname}`;
  } catch {
    /* not a URL */
  }
  return `${WEB_ORIGIN}/`;
}

/** Lower-cases and validates an email; null when malformed or containing LIKE wildcards. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  // `%`, `*` and `\` are LIKE wildcards/escapes in the reps lookup below, so reject them outright.
  return /^[^\s@%*\\]{1,64}@[^\s@%*\\]{1,190}\.[a-z]{2,}$/.test(e) ? e : null;
}

function escapeHtmlAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Builds the raw multipart (text + HTML) RFC 822 message carrying the sign-in link. */
export function buildMessage(to: string, link: string): string {
  const subject = "Your BuildBridge Prospects sign-in link";
  const text = [
    "Tap the link to sign in to BuildBridge Prospects:",
    "",
    link,
    "",
    "It works once and expires in 1 hour. If you didn't ask for it, ignore this email.",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:440px;background:#ffffff;border-radius:12px" cellpadding="0" cellspacing="0">
<tr><td style="padding:28px 28px 8px;font-size:20px;font-weight:bold;color:#111827">BuildBridge Prospects</td></tr>
<tr><td style="padding:0 28px 20px;font-size:15px;line-height:1.5;color:#374151">Tap the button to sign in. It works once and expires in 1 hour.</td></tr>
<tr><td style="padding:0 28px 28px"><a href="${escapeHtmlAttr(link)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">Sign in</a></td></tr>
<tr><td style="padding:0 28px 28px;font-size:12px;color:#6b7280">Didn't ask for this? Ignore it and nothing happens.</td></tr>
</table></td></tr></table></body></html>`;
  const boundary = `bb${Date.now().toString(36)}`;
  return [
    `From: ${FROM}`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text,
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    html,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

interface Env {
  supabaseUrl: string;
  serviceKey: string;
  gmailClientId: string;
  gmailClientSecret: string;
  gmailRefreshToken: string;
}

/** Reads mail/Supabase settings from the environment; null when any is missing. */
export function readEnv(): Env | null {
  const e = {
    supabaseUrl: process.env.SUPABASE_URL ?? "",
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    gmailClientId: process.env.GMAIL_CLIENT_ID ?? "",
    gmailClientSecret: process.env.GMAIL_CLIENT_SECRET ?? "",
    gmailRefreshToken: process.env.GMAIL_REFRESH_TOKEN ?? "",
  };
  return Object.values(e).every(Boolean) ? e : null;
}

/** True when the email belongs to a rep (case-insensitive). */
export async function isRepEmail(env: Env, email: string): Promise<boolean> {
  const url = `${env.supabaseUrl}/rest/v1/reps?select=id&email=ilike.${encodeURIComponent(email.replace(/_/g, "\\_"))}&limit=1`;
  const r = await fetch(url, {
    headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, "Accept-Profile": "bb_prospect" },
  });
  if (!r.ok) throw new Error(`reps lookup ${r.status}`);
  const rows = (await r.json()) as unknown[];
  return rows.length > 0;
}

/** One-time magic link for an EXISTING auth user (never creates one). */
export async function generateLink(env: Env, email: string, redirectTo: string): Promise<string | null> {
  const r = await fetch(`${env.supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", email, redirect_to: redirectTo }),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { action_link?: string; properties?: { action_link?: string } };
  return j.action_link ?? j.properties?.action_link ?? null;
}

/** Sends a raw message through the Gmail API using an OAuth refresh token. */
export async function sendGmail(env: Env, raw: string): Promise<void> {
  const t = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.gmailClientId,
      client_secret: env.gmailClientSecret,
      refresh_token: env.gmailRefreshToken,
      grant_type: "refresh_token",
    }),
  });
  const tj = (await t.json()) as { access_token?: string; error?: string };
  if (!tj.access_token) throw new Error(`gmail token: ${tj.error ?? t.status}`);
  const s = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${tj.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(raw).toString("base64url") }),
  });
  if (!s.ok) throw new Error(`gmail send ${s.status}`);
}
