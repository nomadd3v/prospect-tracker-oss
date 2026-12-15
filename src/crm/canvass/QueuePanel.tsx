// "Today's Queue" panel of CanvassTab. Self-contained: owns
// its own data via useProspects/useScopedRecords/useAppConfig/useToast.

import { useState, useMemo } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Crosshair,
  ListChecks,
  Trash2,
} from "lucide-react";
import CanvassCard from "../CanvassCard";
import ConvertModal from "../ConvertModal";
import { useProspects } from "../../store/ProspectStore";
import { useScopedRecords } from "../../hooks/useScopedRecords";
import { useToast } from "../../components/ui/Toast";
import { useAppConfig } from "../../hooks/useAppConfig";
import type { CanvassStop } from "../../types/prospect";
import { CANVASS_ACTIVE_STATUSES } from "../../types/prospect";
import { recordsInRadius } from "../../lib/clustering";
import { localTodayStr } from "../../lib/date";
import { TODAY, NOW_MS } from "./shared";
import { useSelectedDate } from "../../store/SelectedDateContext";
import { useFeatures } from "../../hooks/useFeature";

/** Today's queue of stops to visit. */
export default function QueuePanel({ onNavigate }: { onNavigate?: (tab: "leads" | "canvass" | "today" | "database" | "route" | "analytics" | "settings") => void }) {
  const { canvassStops, dispatch } = useProspects();
  const feature = useFeatures();
  // Queue date: the shared selected planning date on desk, today on field.
  const { date: queueDate } = useSelectedDate();
  // Auto-pool fallback (Fill Near Me) must respect active list scope.
  //
  const dbRecords = useScopedRecords();
  const { toast } = useToast();
  const { config: appConfig } = useAppConfig();
  const [convertStop, setConvertStop] = useState<CanvassStop | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showFillConfirm, setShowFillConfirm] = useState(false);

  function handleFillNearMe() {
    if (!navigator.geolocation) {
      toast("error", "Geolocation not available in this browser");
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const todayStr = localTodayStr();
        const existingDbIds = new Set(canvassStops.filter((s) => CANVASS_ACTIVE_STATUSES.includes(s.status)).map((s) => s.fromDbId));
        // Track what each filter removes so we can produce a diagnostic toast
        // when the pool is empty. Without this the user just sees "no results"
        // and can't tell if it's scope, cooldown, queue-dedup, or genuine
        // radius exhaustion.
        const scopeSize = dbRecords.length;
        const activePool = dbRecords.filter((r) => !r.inactive && r.status === "unworked");
        const geocoded = activePool.filter((r) => r.lat !== 0 && r.lng !== 0);
        const notInQueue = geocoded.filter((r) => !existingDbIds.has(r.id));
        const pool = notInQueue.filter((r) => !(r.cooldownDate && r.cooldownDate > todayStr));
        const nearby = recordsInRadius(pool, latitude, longitude, appConfig.fillNearRadius);
        const picks = nearby.slice(0, appConfig.fillNearCount);
        if (picks.length === 0) {
          const inQueue = geocoded.length - notInQueue.length;
          const inCooldown = notInQueue.length - pool.length;
          const diag = `Scope: ${scopeSize}, unworked: ${activePool.length}, geocoded: ${geocoded.length}, in-queue: ${inQueue}, cooldown: ${inCooldown}, reachable: ${pool.length}, within 3mi: 0`;
          toast("info", `Nothing within ${appConfig.fillNearRadius}mi — ${diag}`);
          setGpsLoading(false);
          return;
        }
        dispatch({ type: "DB_TO_CANVASS", ids: picks.map((r) => r.id), date: queueDate });
        toast("success", `Added ${picks.length} nearby stops to ${queueDate === todayStr ? "today's" : queueDate} queue`);
        setGpsLoading(false);
      },
      (err) => {
        setGpsLoading(false);
        toast("error", err.code === 1 ? "Location permission denied" : `GPS error: ${err.message}`);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const todayStops = useMemo(
    () =>
      canvassStops
        .filter((s) => s.date === queueDate && CANVASS_ACTIVE_STATUSES.includes(s.status))
        .sort((a, b) => a.priority - b.priority),
    [canvassStops, queueDate]
  );

  const displayedStops = todayStops;

  const visitedCount = canvassStops.filter(
    (s) => s.date === queueDate && s.status !== "not_visited"
  ).length;
  const convertedCount = canvassStops.filter(
    (s) => s.date === queueDate && s.status === "converted"
  ).length;

  function handleConvert(stop: CanvassStop, data: Record<string, unknown>) {
    dispatch({
      type: "CONVERT_STOP_TO_LEAD",
      stopId: stop.id,
      lead: data as never,
    });
    setConvertStop(null);
    toast("success", `${stop.name} converted to lead`);
    onNavigate?.("leads");
  }

  return (
    <div className="space-y-4">
      {/* Stats bar */}
      <div className="flex flex-wrap gap-2">
        <>
            <div className="flex items-center gap-2 bg-surface border border-line rounded-lg px-4 py-2">
              <ListChecks size={16} className="text-accent-fg" />
              <span className="text-sm text-fg-2">Queue: <span className="text-fg-strong font-semibold">{todayStops.length}</span></span>
            </div>
            <div className="flex items-center gap-2 bg-surface border border-line rounded-lg px-4 py-2">
              <CheckCircle2 size={16} className="text-ok-fg" />
              <span className="text-sm text-fg-2">Visited: <span className="text-fg-strong font-semibold">{visitedCount}</span></span>
            </div>
            <div className="flex items-center gap-2 bg-surface border border-line rounded-lg px-4 py-2">
              <ArrowRight size={16} className="text-ok-fg" />
              <span className="text-sm text-fg-2">Converted: <span className="text-fg-strong font-semibold">{convertedCount}</span></span>
            </div>
            {feature("fill_near_me") && (showFillConfirm && todayStops.length > 0 ? (
              <div className="ml-auto flex items-center gap-2 px-3 py-2 bg-accent-soft border border-accent/20 rounded-lg">
                <span className="text-xs text-accent-fg">
                  Add nearby to existing {todayStops.length}-stop route?
                </span>
                <button
                  onClick={() => {
                    setShowFillConfirm(false);
                    handleFillNearMe();
                  }}
                  className="px-2 py-0.5 text-xs font-medium bg-accent hover:bg-accent-strong text-accent-on rounded transition-colors"
                >
                  Yes
                </button>
                <button
                  onClick={() => setShowFillConfirm(false)}
                  className="px-2 py-0.5 text-xs text-fg-muted hover:text-fg transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  if (todayStops.length > 0) setShowFillConfirm(true);
                  else handleFillNearMe();
                }}
                disabled={gpsLoading}
                className="ml-auto flex items-center gap-1.5 px-3 py-2 bg-accent-soft border border-accent/30 rounded-lg text-sm text-accent-fg hover:bg-accent/30 transition-colors disabled:opacity-50"
              >
                <Crosshair size={14} className={gpsLoading ? "animate-pulse" : ""} />
                {gpsLoading ? "Locating..." : "Fill Near Me"}
              </button>
            ))}
            {feature("clear_queue") && todayStops.length > 0 && (
              showClearConfirm ? (
                <div className="flex items-center gap-2 px-3 py-2 bg-danger-soft border border-danger/20 rounded-lg">
                  <span className="text-xs text-danger-fg">Clear all {todayStops.length}?</span>
                  <button
                    onClick={() => {
                      dispatch({ type: "DELETE_STOPS_BULK", ids: todayStops.map((s) => s.id) });
                      setShowClearConfirm(false);
                      toast("info", `Cleared ${todayStops.length} stops from queue`);
                    }}
                    className="px-2 py-0.5 text-xs font-medium bg-danger hover:bg-danger-strong text-danger-on rounded transition-colors"
                  >
                    Yes
                  </button>
                  <button
                    onClick={() => setShowClearConfirm(false)}
                    className="px-2 py-0.5 text-xs text-fg-muted hover:text-fg transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowClearConfirm(true)}
                  className="flex items-center gap-1.5 px-3 py-2 bg-danger-soft border border-danger/20 rounded-lg text-sm text-danger-fg hover:bg-danger/20 transition-colors"
                >
                  <Trash2 size={14} /> Clear Queue
                </button>
              )
            )}
        </>
      </div>

      {displayedStops.length === 0 && (
        <div className="text-center py-16 text-fg-subtle">
          <ClipboardList size={40} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm">No stops in today's queue.</p>
          <p className="text-xs mt-1">Add stops from the "Add Stop" tab or import from your database.</p>
        </div>
      )}

      {/* Stop cards — rendered by CanvassCard (full feature set) */}
      <div className="space-y-2">
        {displayedStops.map((stop) => {
          const daysDiff = stop.date
            ? Math.floor((NOW_MS - new Date(stop.date).getTime()) / 86_400_000)
            : null;
          const ageLabel =
            daysDiff === 0 ? "today"
            : daysDiff === 1 ? "yesterday"
            : daysDiff != null && daysDiff > 1 ? `${daysDiff}d ago`
            : undefined;
          const overdue = stop.followUpDate
            ? stop.followUpDate < TODAY
            : false;
          return (
            <CanvassCard
              key={stop.id}
              stop={stop}
              ageLabel={ageLabel}
              overdue={overdue}
              onConvert={(s) => setConvertStop(s)}
            />
          );
        })}
      </div>

      {convertStop && (
        <ConvertModal
          stop={convertStop}
          onClose={() => setConvertStop(null)}
          onConvert={(data) => handleConvert(convertStop, data)}
        />
      )}
    </div>
  );
}
