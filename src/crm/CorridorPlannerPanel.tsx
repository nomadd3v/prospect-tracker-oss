/**
 * CorridorPlannerPanel — select DB records along a start→end corridor and
 * park them in the Canvass queue.
 *
 * Notes:
 * - The route-planner endpoint config comes from useAppConfig() (persisted in
 *   Supabase app_config, not localStorage), so it survives a device switch.
 * - Geocoding goes through geocode() in src/lib/geocode.ts.
 * - DbRecord fields: lat/lng, score, priority, name, address, phone, website,
 *   menuLink, email.
 * - CanvassStop uses fromDbId (not fromDb).
 * - Custom addresses stored in Supabase app_config via useAppConfig, not
 *   localStorage. (appConfig has rxlCustomStart / rxlCustomEnd added in Phase B2.)
 * - Dispatch: ADD_STOP (one-at-a-time) + BULK_UPDATE_DB_STATUS.
 * - Default visit time: 3 min (cold door-knock). See feedback_canvass_visit_duration.md.
 */

import { useMemo, useState } from "react";
import { Ban } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useScopedRecords } from "../hooks/useScopedRecords";
import AddressInput from "../components/ui/AddressInput";
import { useAppConfig } from "../hooks/useAppConfig";
import type { EndpointChoice } from "../hooks/useAppConfig";
import { geocodeAddress } from "../lib/geocode";
import { selectCorridorStops } from "../lib/corridorPlanner";
import type { LatLng, CorridorResult } from "../lib/corridorPlanner";
import { useSelectedDate } from "../store/SelectedDateContext";
import type { DbRecord, DbStatus } from "../types/prospect";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Mode = "count" | "budget";

type PreviewState = Omit<CorridorResult, "a" | "b"> & {
  a: LatLng;
  b: LatLng;
};

// ---------------------------------------------------------------------------
// Eligible-status filter  (unworked, in_canvass, canvassed, '')
// ---------------------------------------------------------------------------

const ELIGIBLE_STATUSES = new Set<DbStatus>(["unworked", "in_canvass", "canvassed"]);

// ---------------------------------------------------------------------------
// GPS helper
// ---------------------------------------------------------------------------

function getGPS(): Promise<LatLng | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  });
}

// ---------------------------------------------------------------------------
// Endpoint resolution — same semantics as RouteTab.resolveEndpoint so that
// "corridor plan → optimize route" works with the same start/end settings.
// ---------------------------------------------------------------------------

async function resolveEndpoint(
  choice: EndpointChoice,
  homeAddr: string,
  workAddr: string,
  customAddr: string,
  customCoords?: { lat: number; lng: number } | null,
): Promise<LatLng | null> {
  if (choice === "none") return null;

  if (choice === "gps") {
    return getGPS();
  }

  if (choice === "home" || choice === "work") {
    const addr = choice === "home" ? homeAddr : workAddr;
    if (!addr) {
      throw new Error(
        `No ${choice} address saved — set it in Route tab → RouteXL setup.`,
      );
    }
    const coords = await geocodeAddress(addr);
    if (!coords) {
      throw new Error(`Could not geocode ${choice} address.`);
    }
    return coords;
  }

  if (choice === "custom") {
    const raw = customAddr.trim();
    if (!raw) {
      throw new Error("Enter a custom address in the field below.");
    }
    if (customCoords) {
      return customCoords;
    }
    const coords = await geocodeAddress(raw);
    if (!coords) {
      throw new Error(`Could not geocode custom address: "${raw}"`);
    }
    return coords;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Priority color helper (matches DatabaseTab PRIORITY_CONFIG colors)
// ---------------------------------------------------------------------------

const PRIORITY_TEXT: Record<string, string> = {
  fire: "text-danger-fg",
  hot: "text-hot-fg",
  warm: "text-warn-fg",
  cold: "text-accent-fg",
  dead: "text-fg-subtle",
};

function priorityLabel(priority: string): string {
  return priority.charAt(0).toUpperCase() + priority.slice(1);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function CorridorPlannerPanel() {
  const { canvassStops, dispatch } = useProspects();
  const dbRecords = useScopedRecords();
  const { config: appConfig, update: updateAppConfig } = useAppConfig();

  // Corridor-specific local state — start/end choices shared with RouteTab via appConfig
  const [startChoice, setStartChoice] = useState<EndpointChoice>(
    appConfig.rxlStartChoice ?? "gps",
  );
  const [endChoice, setEndChoice] = useState<EndpointChoice>(
    appConfig.rxlEndChoice ?? "none",
  );
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [customStartCoords, setCustomStartCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [customEndCoords, setCustomEndCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Target date the created stops are stamped with. Seeded from the shared
  // selected planning date (desk) / today (field); editable per plan.
  const { date: selectedDate } = useSelectedDate();
  const [targetDate, setTargetDate] = useState(selectedDate);
  const [seededDate, setSeededDate] = useState(selectedDate);
  if (seededDate !== selectedDate) {
    // Follow the shared date when it changes elsewhere (Route/Map/Canvass).
    setSeededDate(selectedDate);
    setTargetDate(selectedDate);
  }

  const [mode, setMode] = useState<Mode>("count");
  const [count, setCount] = useState(10);
  const [minutes, setMinutes] = useState(120);
  const [widthMiles, setWidthMiles] = useState(2);

  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  const hasHome = Boolean(appConfig.rxlHomeAddr);
  const hasWork = Boolean(appConfig.rxlWorkAddr);

  // Active-queue exclusion: avoid recommending stops already parked in Canvass
  const activeQueueIds = useMemo(
    () => new Set(canvassStops.map((s) => s.fromDbId).filter(Boolean)),
    [canvassStops],
  );

  // Eligible record pool: has coordinates, not chain-dropped, status eligible,
  // and not soft-deleted (inactive).
  const pool = useMemo(
    () =>
      dbRecords.filter(
        (r): r is DbRecord =>
          r != null &&
          Boolean(r.id) &&
          !r.inactive &&
          ELIGIBLE_STATUSES.has(r.status) &&
          !activeQueueIds.has(r.id) &&
          typeof r.lat === "number" &&
          typeof r.lng === "number" &&
          (r.lat !== 0 || r.lng !== 0),
      ),
    [dbRecords, activeQueueIds],
  );

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  function handleStartChange(choice: EndpointChoice) {
    setStartChoice(choice);
    updateAppConfig({ rxlStartChoice: choice });
  }

  function handleEndChange(choice: EndpointChoice) {
    setEndChoice(choice);
    updateAppConfig({ rxlEndChoice: choice });
  }

  async function handlePreview() {
    setError(null);
    setToast("");
    setPreview(null);
    setBusy(true);
    try {
      if (endChoice === "none") {
        throw new Error(
          "Pick an End — a corridor needs two endpoints.",
        );
      }
      const [a, b] = await Promise.all([
        resolveEndpoint(startChoice, appConfig.rxlHomeAddr, appConfig.rxlWorkAddr, customStart, customStartCoords),
        resolveEndpoint(endChoice, appConfig.rxlHomeAddr, appConfig.rxlWorkAddr, customEnd, customEndCoords),
      ]);
      if (!a || !b) {
        throw new Error("Could not resolve start or end coordinates.");
      }
      const result = selectCorridorStops(pool, a, b, {
        widthMiles: Number(widthMiles),
        mode,
        count: Number(count),
        minutes: Number(minutes),
      });
      setPreview({ ...result, a, b });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleAdd() {
    if (!preview || preview.stops.length === 0) return;

    const existingFromDbIds = new Set(canvassStops.map((s) => s.fromDbId));
    const existingNames = new Set(
      canvassStops.map((s) => s.name.toLowerCase()),
    );

    const todayStr = targetDate;

    let addedCount = 0;
    const dbIdsToUpdate: string[] = [];

    for (const [i, r] of preview.stops.entries()) {
      if (existingFromDbIds.has(r.id) || existingNames.has(r.businessName.toLowerCase())) {
        continue;
      }

      // ADD_STOP omits id/notesLog/history/convertedLeadId/createdAt/updatedAt —
      // the reducer generates those automatically.
      dispatch({
        type: "ADD_STOP",
        stop: {
          name: r.businessName,
          address: r.address,
          city: r.city,
          state: "",
          zip: r.zip,
          phone: r.verifiedPhone || r.scrapedPhone,
          email: r.verifiedEmail || r.scrapedEmail,
          website: r.website,
          status: "not_visited",
          date: todayStr,
          priority: i,          // insertion order = initial sort order
          notes: `Corridor plan: ${
            mode === "count" ? `top ${count} stops` : `${minutes}-min budget`
          }, ${widthMiles}-mi width`,
          followUpDate: "",
          fromDbId: r.id,
          lat: r.lat,
          lng: r.lng,
        },
      });

      dbIdsToUpdate.push(r.id);
      addedCount++;
    }

    if (dbIdsToUpdate.length > 0) {
      dispatch({
        type: "BULK_UPDATE_DB_STATUS",
        ids: dbIdsToUpdate,
        status: "in_canvass" as const,
      });
    }

    const skipped = preview.stops.length - addedCount;
    flash(
      addedCount === 0
        ? `Nothing added — all ${skipped} already in the Canvass queue.`
        : skipped > 0
          ? `Added ${addedCount} to Canvass queue (${skipped} already present).`
          : `Added ${addedCount} to Canvass queue. Open Route tab to optimize.`,
    );
    setPreview(null);
  }

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const START_OPTIONS: EndpointChoice[] = ["gps", "home", "work", "custom"];
  const END_OPTIONS: EndpointChoice[] = ["none", "gps", "home", "work", "custom"];

  const CHOICE_LABELS: Record<EndpointChoice, string> = {
    gps: "GPS",
    home: "Home",
    work: "Work",
    custom: "Custom…",
    none: "None",
  };

  return (
    <div className="rounded-xl border border-line bg-sunk p-3 mb-3">
      {/* Header */}
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <span className="text-sm font-semibold text-fg">
          Corridor Planner
        </span>
        <span className="text-xs text-fg-subtle">
          Pick stops along a start→end corridor and park them in Canvass queue.
        </span>
      </div>

      {/* Endpoint selectors */}
      <div className="flex flex-wrap gap-x-5 gap-y-2 items-center mb-2">
        {/* Start */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-fg-muted shrink-0">Start:</span>
          <div className="flex flex-wrap gap-1">
            {START_OPTIONS.map((opt) => {
              const disabled =
                (opt === "home" && !hasHome) ||
                (opt === "work" && !hasWork);
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleStartChange(opt)}
                  title={
                    disabled
                      ? `Set ${opt} address in Route tab → RouteXL setup`
                      : CHOICE_LABELS[opt]
                  }
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                    startChoice === opt
                      ? "text-fg-strong"
                      : "text-fg-muted hover:text-fg"
                  }`}
                  style={{
                    background: startChoice === opt ? "var(--c-accent)" : "var(--c-raised)",
                  }}
                >
                  {CHOICE_LABELS[opt]}
                </button>
              );
            })}
          </div>
        </div>

        {/* End */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-fg-muted shrink-0">End:</span>
          <div className="flex flex-wrap gap-1">
            {END_OPTIONS.map((opt) => {
              const disabled =
                (opt === "home" && !hasHome) ||
                (opt === "work" && !hasWork);
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleEndChange(opt)}
                  title={
                    disabled
                      ? `Set ${opt} address in Route tab → RouteXL setup`
                      : CHOICE_LABELS[opt]
                  }
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                    endChoice === opt
                      ? "text-fg-strong"
                      : "text-fg-muted hover:text-fg"
                  }`}
                  style={{
                    background: endChoice === opt ? "var(--c-accent)" : "var(--c-raised)",
                  }}
                >
                  {CHOICE_LABELS[opt]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Custom address inputs */}
      {(startChoice === "custom" || endChoice === "custom") && (
        <div className="flex flex-wrap gap-2 mb-2">
          {startChoice === "custom" && (
            <div className="flex-1 min-w-[200px]">
              <AddressInput
                value={customStart}
                onChange={(v) => { setCustomStart(v); setCustomStartCoords(null); }}
                onSelect={(s) => { setCustomStart(s.label); setCustomStartCoords({ lat: s.lat, lng: s.lng }); }}
                placeholder="Start address"
                className="w-full px-2 py-1 rounded-md text-xs bg-surface border border-line text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
              />
            </div>
          )}
          {endChoice === "custom" && (
            <div className="flex-1 min-w-[200px]">
              <AddressInput
                value={customEnd}
                onChange={(v) => { setCustomEnd(v); setCustomEndCoords(null); }}
                onSelect={(s) => { setCustomEnd(s.label); setCustomEndCoords({ lat: s.lat, lng: s.lng }); }}
                placeholder="End address"
                className="w-full px-2 py-1 rounded-md text-xs bg-surface border border-line text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
              />
            </div>
          )}
        </div>
      )}

      {/* Mode + params row */}
      <div className="flex flex-wrap gap-x-4 gap-y-2 items-center mb-2">
        {/* Mode toggle */}
        <div className="flex gap-1">
          {(["count", "budget"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium border border-line transition-colors ${
                mode === m
                  ? "bg-accent text-accent-on border-accent"
                  : "bg-raised text-fg-muted hover:text-fg"
              }`}
            >
              {m === "count" ? "By stops" : "By time"}
            </button>
          ))}
        </div>

        {/* Count or minutes */}
        {mode === "count" ? (
          <label className="flex items-center gap-1.5 text-xs text-fg-muted">
            Stops:
            <input
              type="number"
              min={1}
              max={50}
              value={count || ""}
              onChange={(e) => setCount(Number(e.target.value))}
              onBlur={() => setCount((v) => Math.max(1, Math.min(50, v || 1)))}
              className="w-14 px-1.5 py-1 rounded-md bg-surface border border-line text-fg text-xs focus:outline-none focus:border-accent/50"
            />
          </label>
        ) : (
          <label className="flex items-center gap-1.5 text-xs text-fg-muted">
            Minutes:
            <input
              type="number"
              min={30}
              max={600}
              step={15}
              value={minutes || ""}
              onChange={(e) => setMinutes(Number(e.target.value))}
              onBlur={() => setMinutes((v) => Math.max(30, Math.min(600, v || 30)))}
              className="w-18 px-1.5 py-1 rounded-md bg-surface border border-line text-fg text-xs focus:outline-none focus:border-accent/50"
            />
          </label>
        )}

        {/* Width */}
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          Width:
          <select
            value={widthMiles}
            onChange={(e) => setWidthMiles(Number(e.target.value))}
            className="px-1.5 py-1 rounded-md bg-surface border border-line text-fg text-xs focus:outline-none focus:border-accent/50"
          >
            <option value={0.5}>0.5 mi</option>
            <option value={1}>1 mi</option>
            <option value={2}>2 mi</option>
            <option value={5}>5 mi</option>
            <option value={10}>10 mi</option>
          </select>
        </label>

        {/* Target date for the created stops */}
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          Plan for
          <input
            type="date"
            value={targetDate}
            onChange={(e) => { if (e.target.value) setTargetDate(e.target.value); }}
            className="bg-page border border-line rounded px-2 py-1 text-xs text-fg focus:outline-none focus:border-accent/50 [color-scheme:dark]"
            aria-label="Corridor plan target date"
          />
        </label>

        {/* Preview button */}
        <button
          type="button"
          onClick={handlePreview}
          disabled={busy || pool.length === 0}
          className="px-3 py-1 rounded-md text-xs font-medium bg-accent text-accent-on hover:bg-accent-strong disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {busy ? "Previewing…" : "Preview"}
        </button>

        <span className="text-xs text-fg-subtle">{pool.length} eligible records</span>
      </div>

      {/* Toast / Error */}
      {toast && (
        <div className="mt-1.5 text-xs text-accent-fg">{toast}</div>
      )}
      {error && (
        <div className="mt-1.5 text-xs text-danger-fg">{error}</div>
      )}

      {/* Preview results */}
      {preview && (
        <div className="mt-3">
          <div className="text-xs text-fg-muted mb-1.5">
            {preview.stops.length} stops · ~{preview.estMinutes} min round trip ·{" "}
            {preview.rejected} records outside corridor
          </div>
          <div
            className="flex flex-col gap-0.5 max-h-60 overflow-y-auto mb-2 rounded-lg border border-line bg-sunk"
          >
            {preview.stops.map((r, i) => (
              <div
                key={r.id}
                className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-surface"
              >
                <span className="text-fg-subtle w-5 text-right shrink-0">
                  {i + 1}.
                </span>
                <span className="flex-1 text-fg truncate">{r.businessName}</span>
                <span
                  className={`shrink-0 ${PRIORITY_TEXT[r.priority] ?? "text-fg-subtle"}`}
                >
                  {priorityLabel(r.priority)} {r.score}
                </span>
                <button
                  onClick={() => {
                    dispatch({ type: "TOGGLE_DB_INACTIVE", id: r.id, inactive: true });
                    setPreview((prev) => prev && { ...prev, stops: prev.stops.filter((s) => s.id !== r.id) });
                    setToast(`Marked "${r.businessName}" inactive`);
                  }}
                  title="Mark inactive (retain in DB)"
                  className="shrink-0 p-1 rounded text-fg-subtle hover:text-fg hover:bg-hover"
                >
                  <Ban size={12} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={preview.stops.length === 0}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-accent text-accent-on hover:bg-accent-strong disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Add {preview.stops.length} to Canvass queue ({targetDate})
          </button>
        </div>
      )}
    </div>
  );
}
