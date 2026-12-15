/**
 * Auto-queue heartbeat panel (desk / Analytics).
 *
 * The weekly canvass list is built by a scheduled database job (bb_prospect.build_weekly_canvass_list).
 * The whole point of this panel is that a scheduler nobody can see failing is the
 * same as no scheduler: it goes RED when nothing has run in 8 days, which is the
 * signal that was missing when list building silently stopped for months.
 *
 * Also carries two manual affordances:
 *   - "Build my week now"  — calls the SAME rpc the cron calls
 *   - "Skip this week"     — sets the skip override (still logs a job_runs row)
 */
import { useCallback, useEffect, useState } from "react";
import { Activity, PlayCircle, CalendarOff, RefreshCw } from "lucide-react";
import {
  autoQueueStatus,
  buildWeeklyListNow,
  fetchAutoQueueHealth,
  setAutoQueueSkip,
  skipUntilDate,
  type AutoQueueHealthRow,
  type AutoQueueTone,
} from "../lib/autoQueue";

const TONE: Record<AutoQueueTone, { dot: string; text: string; ring: string }> = {
  ok: { dot: "bg-ok", text: "text-ok-fg", ring: "border-ok/25" },
  warn: { dot: "bg-warn", text: "text-warn-fg", ring: "border-warn/25" },
  bad: { dot: "bg-danger", text: "text-danger-fg", ring: "border-danger/40" },
};

const BTN =
  "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed";

/** Shows weekly auto-queue health and offers "build now" / "skip this week". */
export default function AutoQueuePanel() {
  const [row, setRow] = useState<AutoQueueHealthRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const applyHealth = useCallback(
    (res: Awaited<ReturnType<typeof fetchAutoQueueHealth>>) => {
      setLoading(false);
      if (res.ok) {
        setRow(res.data);
        setMsg(null);
      } else {
        setRow(null);
        // Before the migration is applied the view does not exist — say so plainly
        // rather than rendering a false-green "never ran".
        setMsg(res.error);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    applyHealth(await fetchAutoQueueHealth());
  }, [applyHealth]);

  // Initial load. The state updates happen after the await, never synchronously
  // inside the effect body.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetchAutoQueueHealth();
      if (!cancelled) applyHealth(res);
    })();
    return () => {
      cancelled = true;
    };
  }, [applyHealth]);

  const onBuildNow = useCallback(async () => {
    setBusy(true);
    const res = await buildWeeklyListNow();
    setBusy(false);
    setMsg(
      res.ok
        ? res.data.status === "built"
          ? `Built list ${res.data.list_id?.slice(0, 8)} — ${res.data.queued ?? 0} queued of ${res.data.considered ?? 0} eligible.`
          : `Job ran: ${res.data.status} (${res.data.considered ?? 0} eligible).`
        : `Build failed: ${res.error}`,
    );
    await refresh();
  }, [refresh]);

  const onSkipWeek = useCallback(async () => {
    setBusy(true);
    const until = skipUntilDate();
    const res = await setAutoQueueSkip(until);
    setBusy(false);
    setMsg(res.ok ? `Auto-queue skipped through ${until}.` : `Skip failed: ${res.error}`);
    await refresh();
  }, [refresh]);

  const onClearSkip = useCallback(async () => {
    setBusy(true);
    const res = await setAutoQueueSkip(null);
    setBusy(false);
    setMsg(res.ok ? "Skip override cleared." : `Clear failed: ${res.error}`);
    await refresh();
  }, [refresh]);

  const status = autoQueueStatus(row);
  const tone = TONE[status.tone];

  return (
    <div className={`bg-surface border ${tone.ring} rounded-lg p-5`}>
      <div className="flex items-center gap-2 mb-4">
        <div className="w-7 h-7 rounded-lg bg-accent-soft flex items-center justify-center">
          <Activity className="w-3.5 h-3.5 text-accent-fg" />
        </div>
        <h3 className="text-sm font-semibold text-fg-strong">Weekly Auto-Queue</h3>
        <button
          onClick={() => void refresh()}
          disabled={loading || busy}
          title="Refresh"
          className="ml-auto text-fg-subtle hover:text-fg-2 transition disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="flex items-start gap-2.5">
        <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${tone.dot}`} aria-hidden />
        <div className="min-w-0">
          <p className={`text-sm font-semibold ${tone.text}`}>{status.headline}</p>
          <p className="text-xs text-fg-muted mt-0.5">{status.detail}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 mt-4">
        <button
          onClick={() => void onBuildNow()}
          disabled={busy}
          className={`${BTN} bg-accent-soft text-accent-fg hover:bg-accent/25 border border-accent/20`}
        >
          <PlayCircle className="w-3.5 h-3.5" />
          Build my week now
        </button>
        <button
          onClick={() => void onSkipWeek()}
          disabled={busy}
          className={`${BTN} bg-warn-soft text-warn-fg hover:bg-warn/25 border border-warn/20`}
        >
          <CalendarOff className="w-3.5 h-3.5" />
          Skip this week
        </button>
        <button
          onClick={() => void onClearSkip()}
          disabled={busy}
          className={`${BTN} bg-raised text-fg-2 hover:bg-hover border border-line`}
        >
          Clear skip
        </button>
      </div>

      {msg && <p className="text-xs text-fg-muted mt-3 break-words">{msg}</p>}
    </div>
  );
}
