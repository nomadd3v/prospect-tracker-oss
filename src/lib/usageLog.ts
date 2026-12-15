// Feature-usage telemetry.
//
// Logs which features the rep actually uses (tab opens + major actions)
// to guide which features to keep. Best-effort
// and NEVER throws into the UI. Events are FEATURE IDENTIFIERS ONLY — never
// lead/customer content (privacy rule).
//
// Buffered + debounced: events collect in memory and flush as one multi-row
// insert (8s debounce or 25 events). On failure/offline, rows fall back to the
// offline queue so a field day with spotty signal doesn't lose the data. On app
// background (visibilitychange→hidden), the buffer is synchronously persisted to
// the queue so nothing is lost when the OS kills the webview.

import { getSupabase } from "./supabase";
import { enqueue } from "./offlineQueue";

export type UsageKind = "tab" | "action";

interface UsageRow {
  rep_id: string | null;
  event: UsageKind;
  name: string;
  meta?: Record<string, unknown>;
  created_at: string;
}

const FLUSH_MS = 8000;
const MAX_BUFFER = 25;

let repId: string | null = null;
const buffer: UsageRow[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** Set the current rep so events are attributable across the rep's devices. */
export function setUsageRep(id: string | null): void {
  repId = id;
}

/**
 * Record a feature interaction. `name` is a stable identifier (e.g. "canvass",
 * "curated_import"); `meta` carries only coarse tags (scope, count) — NEVER
 * customer/lead content. Fire-and-forget.
 */
export function logUsage(event: UsageKind, name: string, meta?: Record<string, unknown>): void {
  try {
    buffer.push({ rep_id: repId, event, name, meta, created_at: new Date().toISOString() });
    if (buffer.length >= MAX_BUFFER) {
      void flushUsage();
      return;
    }
    if (timer === null) {
      timer = setTimeout(() => void flushUsage(), FLUSH_MS);
    }
  } catch {
    /* telemetry must never break the app */
  }
}

/** Flush buffered events as one insert; on any failure, fall back to the queue. */
export async function flushUsage(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (buffer.length === 0) return;
  const rows = buffer.splice(0, buffer.length);
  try {
    const client = getSupabase();
    if (!client) {
      enqueue("usage_events", "upsert", rows);
      return;
    }
    const { error } = await client.from("usage_events").insert(rows);
    if (error) enqueue("usage_events", "upsert", rows);
  } catch {
    enqueue("usage_events", "upsert", rows);
  }
}

/** Synchronously persist the buffer (used on app-background — async insert may be cut off). */
function persistBuffer(): void {
  if (buffer.length === 0) return;
  const rows = buffer.splice(0, buffer.length);
  try {
    enqueue("usage_events", "upsert", rows);
  } catch {
    /* best-effort */
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistBuffer();
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", persistBuffer);
}
