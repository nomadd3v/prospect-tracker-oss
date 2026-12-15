// Owner-only bug-report button ("FAB") client logic. Self-contained: it talks
// only to this app's /api/fab relay, which holds the mailbox key. Nothing here
// captures input values or lead/contact data beyond a tapped element's visible label.
import { API_ORIGIN } from "./apiBase";
import { proxyAuthHeaders } from "./proxyAuth";

/** Local-storage key holding this install's anonymous id. */
export const FAB_INSTALL_KEY = "bb-fab-install";
/** Local-storage key caching whether the bug-report button is enabled. */
export const FAB_FEATURES_KEY = "bb-fab-features";
/** How often (ms) the enabled flag is re-checked with the server. */
export const FAB_POLL_MS = 5 * 60 * 1000;
/** Maximum number of UI elements a report can reference. */
export const MAX_PICKS = 4;
/** Maximum length of a pick label. */
export const LABEL_MAX = 120;

/** URL of the bug-report relay endpoint. */
export function fabUrl(): string {
  const v: unknown = import.meta.env.VITE_AI_RANK_URL;
  const base = typeof v === "string" && v.trim() ? v.trim().replace(/\/api\/rank\/?$/, "") : API_ORIGIN;
  return `${base}/api/fab`;
}

function randomId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Stable per-device id, minted once and kept in localStorage. */
export function getInstallId(): string {
  try {
    const have = localStorage.getItem(FAB_INSTALL_KEY);
    if (have && have.length >= 1 && have.length <= 128 && have !== "*") return have;
    const id = randomId();
    localStorage.setItem(FAB_INSTALL_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}

/** Cached enabled flag, or null when it has never been fetched. */
export function readCachedEnabled(): boolean | null {
  try {
    const v = localStorage.getItem(FAB_FEATURES_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

function cacheEnabled(on: boolean): void {
  try {
    localStorage.setItem(FAB_FEATURES_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/**
 * Ask the relay whether the button is switched on. Returns the fresh answer
 * (and caches it), or the cached one if the network fails, or null if there is
 * no answer at all yet (the button stays hidden).
 */
export async function fetchFabEnabled(fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const auth = await proxyAuthHeaders();
    if (!auth.Authorization) return readCachedEnabled();
    const r = await fetchImpl(fabUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ op: "features", install: getInstallId(), hint: hint() }),
    });
    if (!r.ok) return readCachedEnabled();
    const j = (await r.json()) as { enabled?: unknown };
    const on = j.enabled === true;
    cacheEnabled(on);
    return on;
  } catch {
    return readCachedEnabled();
  }
}

function hint(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return ua.slice(0, 120);
}

// --- element labels -------------------------------------------------------

const SKIP_TEXT_TAGS = new Set(["input", "textarea", "select"]);

function squash(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Nearest ancestor (or self) worth naming: a control, landmark or tagged element. */
export function pickTarget(el: Element): Element {
  return el.closest("button, a, [role], input, textarea, select, label, h1, h2, h3, li, tr, [data-testid]") ?? el;
}

/** Text of the element with any form controls inside it removed, so typed or selected values never leak in. */
function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("input, textarea, select, [contenteditable]").forEach((n) => n.remove());
  return squash(clone.textContent ?? "");
}

/**
 * "role/tag + accessible name or trimmed text", at most LABEL_MAX chars.
 * Never reads .value; inputs/textareas/selects get only aria-label, placeholder
 * or an associated label, never what was typed or chosen.
 */
export function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role") || tag;
  let name = el.getAttribute("aria-label") || "";
  if (!name && SKIP_TEXT_TAGS.has(tag)) {
    name = el.getAttribute("placeholder") || el.getAttribute("name") || "";
  } else if (!name) {
    name = el.getAttribute("title") || el.getAttribute("alt") || visibleText(el);
  }
  const label = `${role}${role === tag ? "" : `(${tag})`}: ${squash(name)}`.replace(/: $/, "");
  return label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
}

/** Name of the surface (field or desk) the app is currently showing. */
export function currentSurface(): string {
  const { pathname, hash } = window.location;
  return `${pathname}${hash}`.slice(0, 120) || "/";
}

const LETTERS = ["A", "B", "C", "D"];
/** Letter label (A, B, C...) for the nth picked element. */
export function pickLetter(index: number): string {
  return LETTERS[index] ?? "?";
}

export interface FabPick {
  readonly label: string;
}

/** Assemble the report envelope (text, picks, surface, timestamp) sent to the relay. */
export function buildEnvelope(text: string, picks: readonly FabPick[], surface: string, now = Date.now()) {
  return {
    targets: [
      { role: "app", label: "bb-prospects" },
      { role: "origin", label: "bb-prospects" },
      { role: "surface", label: surface },
      ...picks.slice(0, MAX_PICKS).map((p, i) => ({
        role: "element",
        label: p.label,
        chainLabel: pickLetter(i),
      })),
    ],
    text: text.trim(),
    profile: "chain" as const,
    createdMs: now,
  };
}

const REASONS: Record<string, string> = {
  not_enabled: "Reporting is switched off for this device.",
  too_large: "That report is too large.",
  rate_limited: "Too many reports, try again in a bit.",
  queue_full: "The report queue is full, try again later.",
  bad_envelope: "The report was not accepted (malformed).",
  bad_install: "This device id was rejected.",
  fab_not_configured: "Reporting is not configured on the server.",
  mailbox_misconfigured: "The report mailbox is misconfigured.",
  mailbox_unreachable: "Could not reach the report mailbox.",
  unauthorized: "Sign in again to send reports.",
};

export type SendResult = { ok: true } | { ok: false; reason: string };

/** Send a bug report through the API relay; never throws, returns a user-facing reason on failure. */
export async function sendReport(
  text: string,
  picks: readonly FabPick[],
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  try {
    const auth = await proxyAuthHeaders();
    if (!auth.Authorization) return { ok: false, reason: REASONS.unauthorized ?? "Not signed in." };
    const r = await fetchImpl(fabUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({
        op: "report",
        install: getInstallId(),
        envelope: buildEnvelope(text, picks, currentSurface()),
      }),
    });
    let j: { ok?: unknown; error?: unknown } = {};
    try {
      j = (await r.json()) as typeof j;
    } catch {
      /* non-JSON body */
    }
    if (r.ok && j.ok === true) return { ok: true };
    const code = typeof j.error === "string" ? j.error : `http_${r.status}`;
    return { ok: false, reason: REASONS[code] ?? `Report failed (${code}).` };
  } catch {
    return { ok: false, reason: "Network error, nothing was sent." };
  }
}
