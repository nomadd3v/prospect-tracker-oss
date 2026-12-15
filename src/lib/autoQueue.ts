/**
 * Auto-queue client — the weekly canvass list that builds itself.
 *
 * Backed by the auto-queue SQL functions in the baseline schema:
 *   - view    bb_prospect.v_auto_queue_health
 *   - rpc     bb_prospect.build_weekly_canvass_list(p_n, p_route, p_km, p_triggered_by)
 *   - rpc     bb_prospect.set_auto_queue_skip(p_until)
 *   - rpc     bb_prospect.auto_queue_candidate_count(p_route, p_km)
 *
 * WHY THE HEARTBEAT EXISTS: no scheduled job has ever run successfully in this
 * schema, and the closest precedent (the follow_ups RLS gap fixed in migration
 * 022) failed silently for 10 retries with nobody noticing. A scheduler nobody
 * can see failing is the same as no scheduler, so the DB writes a job_runs row
 * on EVERY outcome and this module turns the newest one into a visible state.
 *
 * Two figures, deliberately not conflated:
 *   lastRunAt   — newest run of ANY status. Proves the scheduler is alive.
 *                 This alone drives the red "stale" state.
 *   lastBuiltAt — newest successful build. Informational; a deliberate skip
 *                 must not cry wolf, and two skips must not hide a corpse.
 */
import { getSupabase } from "./supabase";

/** Days without ANY run before the heartbeat goes red. Weekly job + 1 day slack. */
export const STALE_AFTER_DAYS = 8;

export type AutoQueueRunStatus =
  | "built"
  | "empty"
  | "skipped"
  | "disabled"
  | "failed";

export type AutoQueueHealthRow = {
  last_run_at: string | null;
  last_run_status: AutoQueueRunStatus | null;
  last_run_error: string | null;
  last_run_considered: number | null;
  last_built_at: string | null;
  last_built_queued: number | null;
  last_built_list_id: string | null;
  total_runs: number | null;
  is_stale: boolean | null;
};

export type AutoQueueTone = "ok" | "warn" | "bad";

export type AutoQueueStatus = {
  tone: AutoQueueTone;
  /** Headline, e.g. "Last auto-queue: 3d ago, 40 queued". */
  headline: string;
  /** Second line explaining the state / what to do. */
  detail: string;
};

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** "just now" / "3h ago" / "12d ago". Mirrors the ladder used elsewhere in the app. */
export function agoLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "never";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "never";
  const mins = Math.floor((now.getTime() - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Whole days between an ISO timestamp and `now`; null when the timestamp is missing or invalid. */
export function daysSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  return (now.getTime() - then) / 86400000;
}

/**
 * Turn the health view into what the operator actually needs to see.
 * Pure — this is the function the tests pin.
 */
export function autoQueueStatus(
  row: AutoQueueHealthRow | null,
  now: Date = new Date(),
): AutoQueueStatus {
  if (!row || !row.last_run_at) {
    return {
      tone: "bad",
      headline: "Last auto-queue: never",
      detail:
        "The weekly job has never run. Confirm pg_cron is enabled and the schedule exists.",
    };
  }

  const age = daysSince(row.last_run_at, now) ?? 0;
  // Trust the view's own flag when present; recompute client-side otherwise so a
  // stale cached row still goes red.
  const stale = row.is_stale ?? age > STALE_AFTER_DAYS;
  const built = row.last_built_at
    ? `${agoLabel(row.last_built_at, now)}, ${row.last_built_queued ?? 0} queued`
    : "never";

  if (stale) {
    return {
      tone: "bad",
      headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)}`,
      detail: `Nothing has run in ${Math.floor(age)} days — the scheduler is not firing. Last successful build: ${built}.`,
    };
  }

  switch (row.last_run_status) {
    case "built":
      return {
        tone: "ok",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)}, ${row.last_built_queued ?? 0} queued`,
        detail: `Ran clean over ${row.last_run_considered ?? 0} eligible prospects.`,
      };
    case "failed":
      return {
        tone: "bad",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)} — FAILED`,
        detail: row.last_run_error ?? "The job errored. Last successful build: " + built,
      };
    case "empty":
      return {
        tone: "warn",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)} — nothing eligible`,
        detail: `The job ran but found no eligible prospects in the corridor. Last successful build: ${built}.`,
      };
    case "skipped":
      return {
        tone: "warn",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)} — skipped on purpose`,
        detail: `Skip override is set. Last successful build: ${built}.`,
      };
    case "disabled":
      return {
        tone: "warn",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)} — auto-queue is off`,
        detail: `auto_queue_enabled is false. Last successful build: ${built}.`,
      };
    default:
      return {
        tone: "warn",
        headline: `Last auto-queue: ${agoLabel(row.last_run_at, now)}`,
        detail: `Last successful build: ${built}.`,
      };
  }
}

/** Load the health row for the weekly auto-queue job (last run, status, counts). */
export async function fetchAutoQueueHealth(): Promise<Result<AutoQueueHealthRow | null>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await client
    .from("v_auto_queue_health")
    .select(
      "last_run_at,last_run_status,last_run_error,last_run_considered,last_built_at,last_built_queued,last_built_list_id,total_runs,is_stale",
    )
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data as AutoQueueHealthRow | null) ?? null };
}

export type BuildResult = {
  status: AutoQueueRunStatus;
  list_id?: string;
  cell?: string;
  queued?: number;
  considered?: number;
  error?: string;
};

/**
 * "Build my week now" — the SAME function the cron calls, so the manual path can
 * never drift from the automatic one. Overrides skip/disabled by design.
 */
export async function buildWeeklyListNow(opts?: {
  n?: number;
  route?: string;
  km?: number;
}): Promise<Result<BuildResult>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await client.rpc("build_weekly_canvass_list", {
    p_n: opts?.n ?? null,
    p_route: opts?.route ?? null,
    p_km: opts?.km ?? null,
    p_triggered_by: "manual",
  });
  if (error) return { ok: false, error: error.message };
  const result = (data ?? {}) as BuildResult;
  // The function records failures instead of raising (so the job_runs row
  // survives), which means a "successful" RPC can still carry status:"failed".
  if (result.status === "failed") {
    return { ok: false, error: result.error ?? "auto-queue failed" };
  }
  return { ok: true, data: result };
}

/** Skip the week (or any date). Pass null to clear the override. */
export async function setAutoQueueSkip(until: string | null): Promise<Result<string | null>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await client.rpc("set_auto_queue_skip", { p_until: until });
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: ((data as { skip_until?: string | null })?.skip_until) ?? null };
}

/** YYYY-MM-DD for "skip until after the next Sunday run". */
export function skipUntilDate(now: Date = new Date()): string {
  const d = new Date(now.getTime());
  // next Sunday (the cron day), inclusive of today if today is Sunday
  const daysToSunday = (7 - d.getDay()) % 7;
  d.setDate(d.getDate() + daysToSunday);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Read-only "would the job find anything today?" probe. */
export async function fetchCandidateCount(opts?: {
  route?: string;
  km?: number;
}): Promise<Result<{ eligible: number; densest_n: number; densest_cell: string | null }>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: "Supabase not configured" };
  const { data, error } = await client.rpc("auto_queue_candidate_count", {
    p_route: opts?.route ?? "R1",
    p_km: opts?.km ?? 5.0,
  });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    data: data as { eligible: number; densest_n: number; densest_cell: string | null },
  };
}
