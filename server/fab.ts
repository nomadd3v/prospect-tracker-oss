// Signed-in-rep bug-report ("FAB") relay to the shared Supabase mailbox
// (a separate project from the app's own data project). The per-app key
// (FAB_MAILBOX_KEY) lives only here; the browser never sees it.
//
// Mailbox RPCs (PostgREST): fab_features and fab_report. Both take the
// project's publishable key as apikey + Authorization bearer.

export const FAB_APP = "bb-prospects";
/** Request body cap. The mailbox allows 4 MB per report; we ship text only, so stay far below Vercel's 4.5 MB body limit. */
export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_TEXT = 8000;
export const MAX_TARGETS = 8;
export const MAX_LABEL = 200;

export interface FabEnv {
  readonly url: string;
  readonly publishableKey: string;
  readonly key: string;
}

export function readFabEnv(env: NodeJS.ProcessEnv = process.env): FabEnv | null {
  const url = env.FAB_MAILBOX_URL?.trim().replace(/\/+$/, "");
  const publishableKey = env.FAB_MAILBOX_PUBLISHABLE_KEY?.trim();
  const key = env.FAB_MAILBOX_KEY?.trim();
  if (!url || !publishableKey || !key) return null;
  return { url, publishableKey, key };
}

export interface FabTarget {
  readonly role: string;
  readonly label?: string;
  readonly chainLabel?: string;
}
export interface FabEnvelope {
  readonly targets: readonly FabTarget[];
  readonly text: string;
  readonly profile: "chain";
  readonly createdMs: number;
}

export function validInstall(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= 128 && v !== "*";
}

function clip(v: unknown, max: number): string | undefined {
  return typeof v === "string" ? v.slice(0, max) : undefined;
}

/** Rebuild the envelope from known fields only; null when it is not usable. No attachments are accepted. */
export function sanitizeEnvelope(raw: unknown): FabEnvelope | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.text !== "string" || o.text.trim() === "" || o.text.length > MAX_TEXT) return null;
  if (!Array.isArray(o.targets) || o.targets.length === 0 || o.targets.length > MAX_TARGETS) return null;
  const targets: FabTarget[] = [];
  for (const t of o.targets) {
    if (typeof t !== "object" || t === null) return null;
    const r = t as Record<string, unknown>;
    const role = clip(r.role, 32);
    if (!role) return null;
    const label = clip(r.label, MAX_LABEL);
    const chainLabel = clip(r.chainLabel, 4);
    targets.push({
      role,
      ...(label !== undefined ? { label } : {}),
      ...(chainLabel !== undefined ? { chainLabel } : {}),
    });
  }
  const createdMs = typeof o.createdMs === "number" && Number.isFinite(o.createdMs) ? o.createdMs : Date.now();
  return { targets, text: o.text, profile: "chain", createdMs };
}

export type RelayOutcome =
  | { readonly status: number; readonly body: Record<string, unknown> };

async function rpc(
  env: FabEnv,
  fn: string,
  args: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetchImpl(`${env.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: {
        apikey: env.publishableKey,
        Authorization: `Bearer ${env.publishableKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
    if (!r.ok) return null;
    const j: unknown = await r.json();
    return typeof j === "object" && j !== null ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Never throws; any failure reads as "not enabled" so the app carries on without the button. */
export async function relayFeatures(
  env: FabEnv | null,
  install: unknown,
  hint: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<RelayOutcome> {
  if (!env || !validInstall(install)) return { status: 200, body: { enabled: false } };
  const j = await rpc(
    env,
    "fab_features",
    { p_app: FAB_APP, p_key: env.key, p_install: install, p_hint: clip(hint, 120) ?? null },
    fetchImpl,
  );
  if (!j || j.ok !== true) return { status: 200, body: { enabled: false } };
  const features = (j.features ?? {}) as Record<string, unknown>;
  const status = typeof j.status === "string" ? j.status : undefined;
  return {
    status: 200,
    body: {
      enabled: features.enabled === true,
      ...(status !== undefined ? { status } : {}),
    },
  };
}

export async function relayReport(
  env: FabEnv | null,
  install: unknown,
  envelope: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<RelayOutcome> {
  if (!env) return { status: 503, body: { ok: false, error: "fab_not_configured" } };
  if (!validInstall(install)) return { status: 400, body: { ok: false, error: "bad_install" } };
  const clean = sanitizeEnvelope(envelope);
  if (!clean) return { status: 400, body: { ok: false, error: "bad_envelope" } };
  const j = await rpc(
    env,
    "fab_report",
    { p_app: FAB_APP, p_key: env.key, p_install: install, p_envelope: clean },
    fetchImpl,
  );
  if (!j) return { status: 502, body: { ok: false, error: "mailbox_unreachable" } };
  if (j.ok === true) return { status: 200, body: { ok: true, queued: j.queued } };
  const error = typeof j.error === "string" ? j.error : "mailbox_rejected";
  // A bad app key is our misconfiguration, not the caller's: say so without echoing anything sensitive.
  if (error === "bad_key") return { status: 502, body: { ok: false, error: "mailbox_misconfigured" } };
  return { status: 200, body: { ok: false, error } };
}
