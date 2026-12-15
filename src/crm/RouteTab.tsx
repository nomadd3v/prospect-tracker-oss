// Route tab: orders today's stops, shows the route and hands off to Google Maps or Waze.
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
  MapPin, Navigation, Copy, ExternalLink,
  Phone, CheckCircle2, Circle, BarChart3, Route, Map as MapIcon, ClipboardList, Download,
  Shuffle, Loader2, Settings2, X, Home, Briefcase, Ban,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { logUsage } from "../lib/usageLog";
import { useToast } from "../components/ui/Toast";
import AddressInput from "../components/ui/AddressInput";
import { geocodeAddress } from "../lib/geocode";
import { useAppConfig } from "../hooks/useAppConfig";
import type { EndpointChoice } from "../hooks/useAppConfig";
import { useFeatures } from "../hooks/useFeature";
import type { CanvassStop, CanvassStatus } from "../types/prospect";
import { CANVASS_ACTIVE_STATUSES, CANVASS_FOLLOWUP_STATUSES, CANVASS_STATUS_LABELS } from "../types/prospect";
import { fullAddress, googleMapsUrl, googleMapsDirectionsUrl, wazeUrl, chunkArray, sleep, deskStartChoice } from "../lib/routeUrls";
import ConvertModal from "./ConvertModal";
import { useSelectedDate } from "../store/SelectedDateContext";
import DateSelector from "../components/ui/DateSelector";
import { formatShortDate, localTodayStr } from "../lib/date";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STATUS_BADGE_COLORS: Record<CanvassStatus, string> = {
  not_visited: "bg-hover text-fg",
  no_answer: "bg-warn-soft text-warn-fg",
  come_back: "bg-accent-soft text-accent-fg",
  dmu_unavailable: "bg-alt-soft text-alt-fg",
  dropped_folder: "bg-ok-soft text-ok-fg",
  not_interested: "bg-danger-soft text-danger-fg",
  converted: "bg-ok-soft text-ok-fg",
  wrong_type: "bg-hover text-fg-2",
  permanently_closed: "bg-hover text-fg-muted",
  duplicate: "bg-hover text-fg-muted",
  already_customer: "bg-info-soft text-info-fg",
};

type NavProvider = "google" | "waze";

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// RouteXL API
// ---------------------------------------------------------------------------

// Sentinel thrown when RouteXL is unreachable / errors out / takes too long.
// optimizeRoute() catches this specifically to show a calm "try again later"
// toast instead of the raw error message.
const ROUTEXL_UNAVAILABLE = "__routexl_unavailable__";

async function callRouteXL(
  user: string,
  pass: string,
  locations: { address: string; lat: string; lng: string }[],
  extras: Record<string, string | number> = {},
) {
  const params = new URLSearchParams();
  params.set("locations", JSON.stringify(locations));
  for (const [k, v] of Object.entries(extras)) params.set(k, String(v));

  // 15s timeout — without this the optimize button can spin forever if
  // RouteXL is down or the device's network stalls.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  let res: Response;
  try {
    res = await fetch("https://api.routexl.com/tour/", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + btoa(user + ":" + pass),
      },
      body: params.toString(),
      signal: controller.signal,
    });
  } catch (err) {
    // AbortError (timeout) or network failure — surface as unavailable.
    if (err instanceof Error && err.name === "AbortError") throw new Error(ROUTEXL_UNAVAILABLE);
    throw new Error(ROUTEXL_UNAVAILABLE);
  } finally {
    clearTimeout(timeoutId);
  }
  if (res.status === 401) throw new Error("Invalid RouteXL credentials.");
  if (res.status === 403) throw new Error("Too many stops for your RouteXL plan (max 20 free).");
  if (res.status === 429) throw new Error("RouteXL is busy — wait a moment and try again.");
  if (res.status >= 500) throw new Error(ROUTEXL_UNAVAILABLE);
  if (!res.ok) throw new Error("RouteXL error: " + res.status);
  return res.json();
}

// ---------------------------------------------------------------------------
// Endpoint resolution helpers
// ---------------------------------------------------------------------------

interface ResolvedEndpoint {
  lat: number;
  lng: number;
  label: string;
}

interface EndpointCoords { lat: number; lng: number }

async function resolveEndpoint(
  choice: EndpointChoice,
  homeAddr: string,
  workAddr: string,
  onGpsError: (msg: string) => void,
  homeCoords?: EndpointCoords | null,
  workCoords?: EndpointCoords | null,
): Promise<ResolvedEndpoint | null> {
  if (choice === "none") return null;

  if (choice === "gps") {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        onGpsError("Geolocation is not supported by this browser.");
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: "Current GPS" }),
        (err) => {
          const msg =
            err.code === 1 ? "Location permission denied — enable it in device settings." :
            err.code === 2 ? "GPS signal unavailable." :
            "GPS timed out.";
          onGpsError(msg);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 120000 },
      );
    });
  }

  if (choice === "home" || choice === "work") {
    const addr = choice === "home" ? homeAddr : workAddr;
    if (!addr) throw new Error(`No ${choice} address saved — set it in RouteXL setup.`);
    // Use Photon-derived coords if available, skip Nominatim round-trip
    const cached = choice === "home" ? homeCoords : workCoords;
    if (cached) return { lat: cached.lat, lng: cached.lng, label: choice };
    const coords = await geocodeAddress(addr);
    if (!coords) throw new Error(`Could not geocode ${choice} address.`);
    return { lat: coords.lat, lng: coords.lng, label: choice };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function RouteTab({ surface }: { surface?: "field" | "desk" } = {}) {
  const isDesk = surface === "desk";
  const { canvassStops, dbRecords, dispatch } = useProspects();
  const { toast } = useToast();
  const feature = useFeatures();
  const routeTools = feature("route_tools");
  const { config: appConfig, loading: appConfigLoading, update: updateAppConfig } = useAppConfig();
  // Selected planning date — desk mounts SelectedDateProvider so this is the
  // rep's chosen day; field has no provider and gets today (unchanged).
  const { date: selectedDate, setDate: setSelectedDate } = useSelectedDate();
  // Desk keeps its own start choice (never GPS by default) so a desk session
  // doesn't overwrite the phone's saved GPS default in app_config.
  const [deskStart, setDeskStart] = useState<EndpointChoice | null>(null);
  useEffect(() => {
    if (!isDesk || appConfigLoading || deskStart !== null) return;
    setDeskStart(deskStartChoice(appConfig));
  }, [isDesk, appConfigLoading, appConfig, deskStart]);
  const startChoice: EndpointChoice = isDesk ? (deskStart ?? deskStartChoice(appConfig)) : appConfig.rxlStartChoice;
  const [optimizing, setOptimizing] = useState(false);
  const [optStatus, setOptStatus] = useState("");

  const visited = useMemo(() => {
    return new Set<string>(
      canvassStops
        .filter((s) => s.status !== "not_visited" && !CANVASS_FOLLOWUP_STATUSES.includes(s.status))
        .map((s) => s.id),
    );
  }, [canvassStops]);

  const [navProvider, setNavProvider] = useState<NavProvider>(() => {
    return (localStorage.getItem("bb-route-nav-provider") as NavProvider) || "google";
  });

  const [activeLeg, setActiveLeg] = useState(0);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Convert-to-lead modal (triggered when user picks "Converted" in the
  // per-stop status dropdown).
  const [convertStop, setConvertStop] = useState<CanvassStop | null>(null);

  // RouteXL credentials UI
  const [showRxlSetup, setShowRxlSetup] = useState(false);
  const [rxlUser, setRxlUser] = useState(() => localStorage.getItem("bb-routexl-username") || "");
  const [rxlPass, setRxlPass] = useState(() => localStorage.getItem("bb-routexl-password") || "");
  const hasRxlCreds = Boolean(rxlUser && rxlPass);

  // Home/Work address editing state — separate draft so the input feels instant
  // while the debounced appConfig write coalesces. useAppConfig hydrates async
  // from Supabase, so we sync drafts once loading flips false; after that the
  // user owns them until they click "Save addresses".
  const [homeAddrDraft, setHomeAddrDraft] = useState(appConfig.rxlHomeAddr);
  const [workAddrDraft, setWorkAddrDraft] = useState(appConfig.rxlWorkAddr);
  // Photon-derived coords from the last AddressInput selection — avoids a
  // Nominatim geocode call at optimize time. Local state only; cleared when the
  // user types a new string manually (onChange fires without onSelect).
  const [homeAddrCoords, setHomeAddrCoords] = useState<EndpointCoords | null>(null);
  const [workAddrCoords, setWorkAddrCoords] = useState<EndpointCoords | null>(null);
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (appConfigLoading || hydratedRef.current) return;
    hydratedRef.current = true;
    setHomeAddrDraft(appConfig.rxlHomeAddr);
    setWorkAddrDraft(appConfig.rxlWorkAddr);
  }, [appConfigLoading, appConfig.rxlHomeAddr, appConfig.rxlWorkAddr]);

  // Persist nav provider
  useEffect(() => {
    localStorage.setItem("bb-route-nav-provider", navProvider);
  }, [navProvider]);

  // ---------------------------------------------------------------------------
  // Derive today's stops, sorted by priority, visited pushed to bottom
  // ---------------------------------------------------------------------------

  const todayStops = useMemo(() => {
    const active = canvassStops
      .filter((s) => s.date === selectedDate && CANVASS_ACTIVE_STATUSES.includes(s.status))
      .sort((a, b) => a.priority - b.priority);

    const unvisited = active.filter((s) => !visited.has(s.id));
    const done = active.filter((s) => visited.has(s.id));
    return [...unvisited, ...done];
  }, [canvassStops, visited, selectedDate]);

  const legs = useMemo(() => chunkArray(todayStops, 9), [todayStops]);

  // Stats
  const totalStops = todayStops.length;
  const completedStops = todayStops.filter((s) => visited.has(s.id)).length;
  const remainingStops = totalStops - completedStops;
  const progressPct = totalStops > 0 ? Math.round((completedStops / totalStops) * 100) : 0;

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const handleStatusChange = useCallback(
    (id: string, status: CanvassStatus) => {
      // Picking "Converted" must open the Convert flow — otherwise the status
      // is set without ever creating a lead row.
      if (status === "converted") {
        const stop = canvassStops.find((s) => s.id === id);
        if (stop) setConvertStop(stop);
        return;
      }
      dispatch({ type: "UPDATE_STOP_STATUS", id, status });
      toast("success", `Status updated to ${CANVASS_STATUS_LABELS[status]}`);
    },
    [canvassStops, dispatch, toast],
  );

  const handleConvert = useCallback(
    (stop: CanvassStop, data: Record<string, unknown>) => {
      dispatch({
        type: "CONVERT_STOP_TO_LEAD",
        stopId: stop.id,
        lead: data as never,
      });
      setConvertStop(null);
      toast("success", `${stop.name} converted to lead`);
    },
    [dispatch, toast],
  );

  const copyAddresses = useCallback(() => {
    const text = todayStops.map(fullAddress).join("\n");
    navigator.clipboard.writeText(text).then(
      () => toast("success", `Copied ${todayStops.length} addresses`),
      () => toast("error", "Failed to copy addresses"),
    );
  }, [todayStops, toast]);

  const exportRoute = useCallback(() => {
    const headers = ["#", "Business", "Address", "City", "State", "Zip", "Phone", "Status", "Visited"];
    const rows = todayStops.map((s, i) => [
      String(i + 1),
      s.name,
      s.address,
      s.city,
      s.state,
      s.zip,
      s.phone || "",
      s.status,
      visited.has(s.id) ? "Yes" : "No",
    ]);
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `route-${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast("success", `Exported ${todayStops.length} stops`);
  }, [todayStops, visited, toast, selectedDate]);

  function saveRxlCreds() {
    localStorage.setItem("bb-routexl-username", rxlUser);
    localStorage.setItem("bb-routexl-password", rxlPass);
    toast("success", "RouteXL credentials saved");
    setShowRxlSetup(false);
  }

  function clearRxlCreds() {
    localStorage.removeItem("bb-routexl-username");
    localStorage.removeItem("bb-routexl-password");
    setRxlUser("");
    setRxlPass("");
    toast("success", "RouteXL credentials removed");
  }

  function saveHomeWork() {
    updateAppConfig({ rxlHomeAddr: homeAddrDraft, rxlWorkAddr: workAddrDraft });
    toast("success", "Home/Work addresses saved");
  }

  const optimizeRoute = useCallback(async () => {
    const user = localStorage.getItem("bb-routexl-username") || "";
    const pass = localStorage.getItem("bb-routexl-password") || "";
    if (!user || !pass) {
      setShowRxlSetup(true);
      return;
    }

    const unvisited = todayStops.filter((s) => !visited.has(s.id));
    const withAddr = unvisited.filter((s) => s.address);
    if (withAddr.length < 2) {
      toast("info", "Need at least 2 stops with addresses to optimize");
      return;
    }

    setOptimizing(true);
    logUsage("action", "route_optimize", { stops: withAddr.length });
    const dbMap = new Map(dbRecords.map((r) => [r.id, r]));

    try {
      // Step 0: Resolve user-picked start / end endpoints
      setOptStatus("Resolving start/end...");
      const onGpsError = (msg: string) => toast("error", msg);
      const startEp = await resolveEndpoint(
        startChoice,
        appConfig.rxlHomeAddr,
        appConfig.rxlWorkAddr,
        onGpsError,
        homeAddrCoords,
        workAddrCoords,
      );
      const endEp = await resolveEndpoint(
        appConfig.rxlEndChoice,
        appConfig.rxlHomeAddr,
        appConfig.rxlWorkAddr,
        onGpsError,
        homeAddrCoords,
        workAddrCoords,
      );

      // Step 1: Geocode stops missing lat/lng
      const geocoded: { stop: CanvassStop; lat: number; lng: number }[] = [];
      const skipped: CanvassStop[] = [];

      for (let i = 0; i < withAddr.length; i++) {
        const s = withAddr[i];
        if (s.lat && s.lng) {
          geocoded.push({ stop: s, lat: s.lat, lng: s.lng });
          continue;
        }
        const dbRec = s.fromDbId ? dbMap.get(s.fromDbId) : undefined;
        if (dbRec?.lat && dbRec?.lng) {
          dispatch({ type: "UPDATE_STOP", id: s.id, updates: { lat: dbRec.lat, lng: dbRec.lng } });
          geocoded.push({ stop: s, lat: dbRec.lat, lng: dbRec.lng });
          continue;
        }
        // Retry up to 3 attempts with backoff before skipping. Nominatim
        // commonly returns null on transient rate-limits; one bad response
        // shouldn't cost us the whole optimization.
        const RETRY_BACKOFFS_MS = [0, 3000, 8000];
        let coords: { lat: number; lng: number } | null = null;
        for (let attempt = 0; attempt < RETRY_BACKOFFS_MS.length; attempt++) {
          if (RETRY_BACKOFFS_MS[attempt] > 0) await sleep(RETRY_BACKOFFS_MS[attempt]);
          setOptStatus(
            `Geocoding ${i + 1}/${withAddr.length}: ${s.name}` +
              (attempt > 0 ? ` (retry ${attempt})` : ""),
          );
          coords = await geocodeAddress(fullAddress(s));
          if (coords) break;
        }
        if (!coords) {
          skipped.push(s);
          continue;
        }
        dispatch({ type: "UPDATE_STOP", id: s.id, updates: { lat: coords.lat, lng: coords.lng } });
        geocoded.push({ stop: s, lat: coords.lat, lng: coords.lng });
        if (i < withAddr.length - 1) await sleep(1100); // Nominatim rate limit
      }

      if (skipped.length > 0) {
        const names = skipped.map((s) => s.name).join(", ");
        toast("info", `Skipped ${skipped.length} stops without coords: ${names}`);
      }

      if (geocoded.length < 2) {
        toast("error", `Need at least 2 geocoded stops. ${skipped.length} failed — try editing their addresses.`);
        return;
      }

      // Step 2: Build locations array, inject start/end waypoints
      setOptStatus(`Optimizing ${geocoded.length} stops...`);
      const locations = geocoded.map((g) => ({
        address: g.stop.id,
        lat: String(g.lat),
        lng: String(g.lng),
      }));

      if (startEp) {
        locations.unshift({ address: "__start__", lat: String(startEp.lat), lng: String(startEp.lng) });
      }
      if (endEp) {
        locations.push({ address: "__end__", lat: String(endEp.lat), lng: String(endEp.lng) });
      }

      // Pin synthetic endpoints so RouteXL doesn't shuffle them into the stop list.
      // fixedstart=1 pins locations[0], fixedfinish=1 pins locations[N-1].
      const extras: Record<string, string | number> = {};
      if (startEp) extras.fixedstart = 1;
      if (endEp) extras.fixedfinish = 1;

      const result = await callRouteXL(user, pass, locations, extras);
      if (!result.route) {
        toast("error", "RouteXL returned no route.");
        return;
      }

      // Step 3: Map optimized order back to stop IDs, strip synthetic waypoints
      const SYNTHETIC = new Set(["__start__", "__end__", "__home__"]);
      const optimizedIds = Object.keys(result.route)
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => result.route[k].name as string)
        .filter((name) => !SYNTHETIC.has(name));

      const optimizedSet = new Set(optimizedIds);
      const remainingIds = todayStops.filter((s) => !visited.has(s.id) && !optimizedSet.has(s.id)).map((s) => s.id);
      const visitedIds = todayStops.filter((s) => visited.has(s.id)).map((s) => s.id);

      dispatch({ type: "REORDER_STOPS", ids: [...optimizedIds, ...remainingIds, ...visitedIds] });
      setActiveLeg(0);

      const skipMsg = skipped.length ? ` (${skipped.length} couldn't geocode)` : "";
      toast("success", `Route optimized — ${optimizedIds.length} stops reordered${skipMsg}`);
    } catch (err) {
      if (err instanceof Error && err.message === ROUTEXL_UNAVAILABLE) {
        toast("error", "RouteXL unavailable — try again later");
      } else {
        toast("error", err instanceof Error ? err.message : "RouteXL optimization failed.");
      }
    } finally {
      setOptimizing(false);
      setOptStatus("");
    }
  }, [todayStops, dbRecords, visited, dispatch, toast, appConfig, homeAddrCoords, workAddrCoords]);

  const openDirections = useCallback(
    (stopsSlice: CanvassStop[]) => {
      const addresses = stopsSlice.map(fullAddress);
      if (addresses.length === 0) return;
      if (navProvider === "waze") {
        window.open(wazeUrl(addresses[0]), "_blank");
      } else {
        window.open(googleMapsDirectionsUrl(addresses), "_blank");
      }
    },
    [navProvider],
  );

  // ---------------------------------------------------------------------------
  // Drag and drop
  // ---------------------------------------------------------------------------

  const handleDragStart = (idx: number) => setDragIdx(idx);
  const handleDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    setDragOverIdx(idx);
  };
  const handleDragEnd = () => {
    if (dragIdx !== null && dragOverIdx !== null && dragIdx !== dragOverIdx) {
      const ids = todayStops.map((s) => s.id);
      const [moved] = ids.splice(dragIdx, 1);
      ids.splice(dragOverIdx, 0, moved);
      dispatch({ type: "REORDER_STOPS", ids });
    }
    setDragIdx(null);
    setDragOverIdx(null);
  };

  // ---------------------------------------------------------------------------
  // Render — Main
  // ---------------------------------------------------------------------------

  return (
    <div className="space-y-5">
      {/* ---- Date selector (desk only — field is always today) ---- */}
      {isDesk && (
        <div className="flex flex-wrap items-center gap-3">
          <DateSelector value={selectedDate} onChange={setSelectedDate} label="Route for" />
          {selectedDate !== localTodayStr() && (
            <span className="text-xs text-fg-subtle">Planning view — GPS start is off by default for future days.</span>
          )}
        </div>
      )}

      {/* ---- Stats Bar ---- */}
      <div
        className="rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4"
        style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
      >
        <StatBox label="Total Stops" value={totalStops} icon={<MapPin className="w-4 h-4 text-accent-fg" />} />
        <StatBox label="Remaining" value={remainingStops} icon={<Circle className="w-4 h-4 text-warn-fg" />} />
        <StatBox label="Completed" value={completedStops} icon={<CheckCircle2 className="w-4 h-4 text-ok-fg" />} />
        <div className="flex flex-col justify-center">
          <div className="flex items-center gap-2 mb-1">
            <BarChart3 className="w-4 h-4 text-fg-subtle" />
            <span className="text-xs text-fg-subtle uppercase tracking-wide">Progress</span>
          </div>
          <div className="w-full h-2 rounded-full" style={{ background: "var(--c-raised)" }}>
            <div
              className="h-2 rounded-full transition-all duration-300"
              style={{ width: `${progressPct}%`, background: "var(--c-accent)" }}
            />
          </div>
          <span className="text-xs text-fg-muted mt-1">{progressPct}%</span>
        </div>
      </div>

      {/* ---- Navigation Controls ---- */}
      <div
        className="rounded-xl p-3 space-y-2"
        style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
      >
        {/* Row 1: Nav provider selector + Navigate CTA */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setNavProvider("google")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              navProvider === "google" ? "text-fg-strong" : "text-fg-muted hover:text-fg"
            }`}
            style={{ background: navProvider === "google" ? "var(--c-accent)" : "var(--c-raised)" }}
          >
            Google
          </button>
          <button
            onClick={() => setNavProvider("waze")}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              navProvider === "waze" ? "text-fg-strong" : "text-fg-muted hover:text-fg"
            }`}
            style={{ background: navProvider === "waze" ? "var(--c-accent)" : "var(--c-raised)" }}
          >
            Waze
          </button>
          <div className="h-6 w-px mx-0.5" style={{ background: "var(--c-line)" }} />
          <button
            onClick={() => openDirections(todayStops.filter((s) => !visited.has(s.id)))}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium text-fg-strong transition-colors hover:opacity-90"
            style={{ background: "var(--c-accent)" }}
          >
            <Navigation className="w-4 h-4" />
            {navProvider === "waze" ? "Open in Waze" : "Navigate"}
          </button>
        </div>

        {/* Row 2: Utility actions (route_tools) */}
        {routeTools && <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={copyAddresses}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium text-fg-2 hover:text-fg-strong transition-colors"
            style={{ background: "var(--c-raised)" }}
          >
            <Copy className="w-4 h-4" />
            Copy
          </button>
          <button
            onClick={exportRoute}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium text-fg-2 hover:text-fg-strong transition-colors"
            style={{ background: "var(--c-raised)" }}
          >
            <Download className="w-4 h-4" />
            Export
          </button>
          {(
            <button
              onClick={optimizeRoute}
              disabled={optimizing || todayStops.filter((s) => !visited.has(s.id)).length < 2}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium text-ok-fg hover:text-ok-fg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ background: "var(--c-ok-soft)" }}
            >
              {optimizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shuffle className="w-4 h-4" />}
              {optimizing ? "Optimizing..." : "Optimize"}
            </button>
          )}
          {(
            <button
              onClick={() => setShowRxlSetup(!showRxlSetup)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-fg-subtle hover:text-fg-2 transition-colors"
              style={{ background: "var(--c-raised)" }}
            >
              <Settings2 className="w-3.5 h-3.5" />
              {hasRxlCreds ? "RouteXL ✓" : "RouteXL"}
            </button>
          )}
        </div>}
      </div>

      {/* Optimization status */}
      {optStatus && (
        <div className="rounded-lg px-4 py-2 text-xs text-fg-muted" style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}>
          <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-2" />
          {optStatus}
        </div>
      )}

      {/* RouteXL credentials panel (route_tools only) */}
      {routeTools && showRxlSetup && (
        <div className="rounded-xl p-4" style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}>
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-semibold text-fg-strong">RouteXL API Setup</h3>
              <p className="text-xs text-fg-subtle">Optimizes stop order for shortest route</p>
            </div>
            <button onClick={() => setShowRxlSetup(false)} className="text-fg-subtle hover:text-fg-2">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-fg-subtle mb-3">
            Sign up at{" "}
            <a href="https://www.routexl.com/register" target="_blank" rel="noreferrer" className="text-accent-fg hover:underline">
              routexl.com/register
            </a>
            , then enter your username and password.
          </p>
          <div className="flex flex-wrap gap-2 items-center mb-4">
            <input
              type="text"
              value={rxlUser}
              placeholder="Username"
              onChange={(e) => setRxlUser(e.target.value)}
              className="bg-page border border-line rounded-lg px-3 py-1.5 text-sm text-fg placeholder:text-fg-subtle w-36"
            />
            <input
              type="password"
              value={rxlPass}
              placeholder="Password"
              onChange={(e) => setRxlPass(e.target.value)}
              className="bg-page border border-line rounded-lg px-3 py-1.5 text-sm text-fg placeholder:text-fg-subtle w-36"
            />
            <button
              onClick={saveRxlCreds}
              disabled={!rxlUser || !rxlPass}
              className="px-3 py-1.5 text-sm font-medium text-accent-on bg-accent hover:bg-accent-strong rounded-lg transition-colors disabled:opacity-40"
            >
              Save
            </button>
            {hasRxlCreds && (
              <button
                onClick={clearRxlCreds}
                className="px-3 py-1.5 text-sm font-medium text-danger-fg bg-danger-soft border border-danger/20 rounded-lg hover:bg-danger/20"
              >
                Remove
              </button>
            )}
          </div>

          {/* Home / Work address setup */}
          <div className="border-t pt-3" style={{ borderColor: "var(--c-line)" }}>
            <p className="text-xs font-medium text-fg-2 mb-1 flex items-center gap-1">
              <Home className="w-3.5 h-3.5" /> Home / Work addresses
            </p>
            <p className="text-xs text-fg-subtle mb-2">
              Used by the Start/End endpoint pickers below. Pick from autocomplete to skip geocoding.
            </p>
            <div className="flex flex-wrap gap-2 items-center">
              <div className="w-52">
                <AddressInput
                  value={homeAddrDraft}
                  onChange={(v) => { setHomeAddrDraft(v); setHomeAddrCoords(null); }}
                  onSelect={(s) => { setHomeAddrDraft(s.label); setHomeAddrCoords({ lat: s.lat, lng: s.lng }); }}
                  placeholder="Home address"
                  className="w-full bg-page border border-line rounded-lg px-3 py-1.5 text-sm text-fg placeholder:text-fg-subtle"
                />
              </div>
              <div className="w-52">
                <AddressInput
                  value={workAddrDraft}
                  onChange={(v) => { setWorkAddrDraft(v); setWorkAddrCoords(null); }}
                  onSelect={(s) => { setWorkAddrDraft(s.label); setWorkAddrCoords({ lat: s.lat, lng: s.lng }); }}
                  placeholder="Work address"
                  className="w-full bg-page border border-line rounded-lg px-3 py-1.5 text-sm text-fg placeholder:text-fg-subtle"
                />
              </div>
              <button
                onClick={saveHomeWork}
                className="px-3 py-1.5 text-sm font-medium text-fg bg-hover hover:bg-hover rounded-lg transition-colors"
              >
                Save addresses
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---- Start / End Endpoint Picker (route_tools only) ---- */}
      {routeTools && <EndpointPicker
        startChoice={startChoice}
        endChoice={appConfig.rxlEndChoice}
        homeAddr={appConfig.rxlHomeAddr}
        workAddr={appConfig.rxlWorkAddr}
        onStartChange={(v) => { if (isDesk) setDeskStart(v); else updateAppConfig({ rxlStartChoice: v }); }}
        onEndChange={(v) => updateAppConfig({ rxlEndChoice: v })}
      />}

      {/* ---- Leg Tabs (if >9 stops) ---- */}
      {legs.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {legs.map((leg, i) => {
            const start = i * 9 + 1;
            const end = start + leg.length - 1;
            return (
              <button
                key={i}
                onClick={() => setActiveLeg(i)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  activeLeg === i ? "text-fg-strong" : "text-fg-muted hover:text-fg"
                }`}
                style={{ background: activeLeg === i ? "var(--c-accent-soft)" : "var(--c-surface)", border: "1px solid var(--c-line)" }}
              >
                Leg {i + 1} (stops {start}-{end})
              </button>
            );
          })}
          <button
            onClick={() => {
              const legStops = legs[activeLeg] ?? [];
              openDirections(legStops.filter((s) => !visited.has(s.id)));
            }}
            className="ml-auto flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium text-accent-fg hover:text-accent-fg transition-colors"
            style={{ background: "var(--c-accent-soft)" }}
          >
            <MapIcon className="w-4 h-4" />
            Navigate Leg {activeLeg + 1}
          </button>
        </div>
      )}

      {/* ---- Stop Cards (or empty state) ---- */}
      {todayStops.length === 0 && (
        <div
          className="rounded-xl p-6 flex flex-col items-center text-center"
          style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
        >
          <div className="rounded-full p-3 mb-3" style={{ background: "var(--c-accent-soft)" }}>
            <Route className="w-7 h-7 text-accent-fg" />
          </div>
          <h3 className="text-base font-semibold text-fg-strong mb-1">
            No stops planned for {isDesk ? formatShortDate(selectedDate) : "today"}
          </h3>
          <p className="text-fg-muted text-sm max-w-sm mb-3">
            {isDesk
              ? `Add canvass stops dated ${selectedDate} to start building a route. Configuration above is still editable.`
              : "Add canvass stops with today's date to start building a route. Configuration above is still editable."}
          </p>
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs text-accent-fg"
            style={{ background: "var(--c-accent-soft)" }}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            {isDesk ? "Plan from Database (Week / Corridor Planner) or add stops in Canvass" : "Go to Canvass tab to add stops"}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {(legs[activeLeg] ?? []).map((stop, idx) => {
          const globalIdx = activeLeg * 9 + idx;
          const isVisited = visited.has(stop.id);
          const isDragging = dragIdx === globalIdx;
          const isDragOver = dragOverIdx === globalIdx;

          return (
            <div
              key={stop.id}
              draggable
              onDragStart={() => handleDragStart(globalIdx)}
              onDragOver={(e) => handleDragOver(e, globalIdx)}
              onDragEnd={handleDragEnd}
              className={`rounded-xl p-4 flex items-start gap-4 transition-all cursor-grab active:cursor-grabbing ${
                isDragging ? "opacity-40" : ""
              } ${isDragOver ? "ring-1 ring-accent/50" : ""} ${
                isVisited ? "opacity-50" : ""
              }`}
              style={{
                background: isVisited ? "var(--c-page)" : "var(--c-surface)",
                border: `1px solid ${isDragOver ? "var(--c-accent)" : "var(--c-line)"}`,
              }}
            >
              {/* Route number */}
              <div
                className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold"
                style={{
                  background: isVisited ? "var(--c-raised)" : "var(--c-accent-soft)",
                  color: isVisited ? "var(--c-fg-subtle)" : "var(--c-accent-fg)",
                }}
              >
                {globalIdx + 1}
              </div>

              {/* Main content */}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                  <span className={`font-semibold min-w-0 break-words sm:truncate ${isVisited ? "text-fg-subtle line-through" : "text-fg-strong"}`}>
                    {stop.name}
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_BADGE_COLORS[stop.status]}`}
                  >
                    {CANVASS_STATUS_LABELS[stop.status]}
                  </span>
                </div>

                {/* Address line 1 */}
                <div className="flex items-center gap-1.5 text-sm text-fg-2 mb-0.5">
                  <span className="truncate">{stop.address}</span>
                  <a
                    href={googleMapsUrl(fullAddress(stop))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-shrink-0 text-accent-fg hover:text-accent-fg"
                    title="Open in Google Maps"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                {/* Address line 2 — city, state, zip */}
                {(stop.city || stop.state || stop.zip) && (
                  <p className="text-xs text-fg-subtle mb-1">
                    {[stop.city, stop.state].filter(Boolean).join(", ")} {stop.zip}
                  </p>
                )}

                {/* Phone */}
                {stop.phone && (
                  <a
                    href={`tel:${stop.phone}`}
                    className="inline-flex items-center gap-1 text-xs text-accent-fg hover:text-accent-fg transition-colors"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Phone className="w-3 h-3" />
                    {stop.phone}
                  </a>
                )}
              </div>

              {/* Right side controls */}
              <div className="flex flex-col items-center gap-1 flex-shrink-0">
                {/* Quick status dropdown */}
                <select
                  value={stop.status}
                  onChange={(e) => handleStatusChange(stop.id, e.target.value as CanvassStatus)}
                  className="text-xs rounded-md px-1.5 py-1 border-0 outline-none cursor-pointer text-fg-2 max-w-[104px] sm:max-w-none"
                  style={{ background: isVisited ? "var(--c-ok-soft)" : "var(--c-raised)" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <option value="not_visited">Not Visited</option>
                  <option value="no_answer">No Answer</option>
                  <option value="come_back">Come Back</option>
                  <option value="dmu_unavailable">DMU Unavailable</option>
                  <option value="dropped_folder">Dropped Folder</option>
                  <option value="not_interested">Not Interested</option>
                  <option value="converted">Converted</option>
                  <option value="wrong_type">Wrong Type</option>
                  <option value="permanently_closed">Closed</option>
                  <option value="already_customer">Already Customer</option>
                </select>

                {/* Mark Inactive — removes stop + flags source record. Hides the
                    record for everyone, so it is gated (mark_inactive) and confirmed. */}
                {feature("mark_inactive") && <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const msg = stop.fromDbId
                      ? `Mark "${stop.name}" inactive for everyone? It will be hidden from all lists.`
                      : `Remove "${stop.name}" from the route?`;
                    if (!confirm(msg)) return;
                    if (stop.fromDbId) {
                      dispatch({ type: "TOGGLE_DB_INACTIVE", id: stop.fromDbId, inactive: true });
                      toast("warning", `Marked "${stop.name}" inactive`);
                    } else {
                      dispatch({ type: "DELETE_STOP", id: stop.id });
                      toast("warning", `Removed "${stop.name}" from route`);
                    }
                  }}
                  title="Mark inactive (retain in DB)"
                  className="p-1 rounded text-fg-subtle hover:text-fg hover:bg-hover"
                >
                  <Ban size={13} />
                </button>}
              </div>
            </div>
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

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatBox({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 mb-1">
        {icon}
        <span className="text-xs text-fg-subtle uppercase tracking-wide">{label}</span>
      </div>
      <span className="text-2xl font-bold text-fg-strong">{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// EndpointPicker — Start / End chooser for RouteXL optimization
// ---------------------------------------------------------------------------

const ENDPOINT_LABELS: Record<EndpointChoice, string> = {
  gps: "Current GPS",
  home: "Home",
  work: "Work",
  custom: "Custom…",
  none: "None (open-ended)",
};

function EndpointPicker({
  startChoice,
  endChoice,
  homeAddr,
  workAddr,
  onStartChange,
  onEndChange,
}: {
  startChoice: EndpointChoice;
  endChoice: EndpointChoice;
  homeAddr: string;
  workAddr: string;
  onStartChange: (v: EndpointChoice) => void;
  onEndChange: (v: EndpointChoice) => void;
}) {
  const START_OPTIONS: EndpointChoice[] = ["gps", "home", "work"];
  const END_OPTIONS: EndpointChoice[] = ["none", "gps", "home", "work"];

  return (
    <div
      className="rounded-xl p-3 flex flex-wrap items-center gap-x-5 gap-y-2"
      style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
    >
      <span className="text-xs text-fg-subtle uppercase tracking-wide hidden sm:block">Route endpoints:</span>

      {/* Start picker */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-fg-muted whitespace-nowrap">Start:</span>
        <div className="flex gap-1">
          {START_OPTIONS.map((opt) => {
            const disabled = (opt === "home" && !homeAddr) || (opt === "work" && !workAddr);
            return (
              <button
                key={opt}
                disabled={disabled}
                onClick={() => onStartChange(opt)}
                title={disabled ? `Set ${opt} address in RouteXL setup first` : ENDPOINT_LABELS[opt]}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  startChoice === opt
                    ? "text-fg-strong"
                    : "text-fg-muted hover:text-fg disabled:opacity-30 disabled:cursor-not-allowed"
                }`}
                style={{ background: startChoice === opt ? "var(--c-accent)" : "var(--c-raised)" }}
              >
                {opt === "home" ? <Home className="w-3.5 h-3.5 inline -mt-0.5" /> : null}
                {opt === "work" ? <Briefcase className="w-3.5 h-3.5 inline -mt-0.5" /> : null}
                {" "}{opt === "gps" ? "GPS" : opt === "home" ? "Home" : "Work"}
              </button>
            );
          })}
        </div>
      </div>

      <div className="h-4 w-px hidden sm:block" style={{ background: "var(--c-line)" }} />

      {/* End picker */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-fg-muted whitespace-nowrap">End:</span>
        <div className="flex gap-1">
          {END_OPTIONS.map((opt) => {
            const disabled = (opt === "home" && !homeAddr) || (opt === "work" && !workAddr);
            return (
              <button
                key={opt}
                disabled={disabled}
                onClick={() => onEndChange(opt)}
                title={disabled ? `Set ${opt} address in RouteXL setup first` : ENDPOINT_LABELS[opt]}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  endChoice === opt
                    ? "text-fg-strong"
                    : "text-fg-muted hover:text-fg disabled:opacity-30 disabled:cursor-not-allowed"
                }`}
                style={{ background: endChoice === opt ? "var(--c-accent)" : "var(--c-raised)" }}
              >
                {opt === "home" ? <Home className="w-3.5 h-3.5 inline -mt-0.5" /> : null}
                {opt === "work" ? <Briefcase className="w-3.5 h-3.5 inline -mt-0.5" /> : null}
                {" "}{opt === "none" ? "Open" : opt === "gps" ? "GPS" : opt === "home" ? "Home" : "Work"}
              </button>
            );
          })}
        </div>
      </div>

      {endChoice !== "none" && (
        <span className="text-xs text-ok-fg ml-auto hidden sm:block">
          fixedends enabled
        </span>
      )}
    </div>
  );
}
