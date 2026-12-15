// Map view: Leaflet map of database records, canvass stops and the day's route, with filters and popups.
import { useTheme } from "../hooks/useTheme";
import { useState, useMemo, useEffect, useCallback } from "react";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  Polyline,
  Marker,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Filter,
  Eye,
  EyeOff,
  Navigation,
  RotateCcw,
  ChevronDown,
  LocateFixed,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useSelectedDate } from "../store/SelectedDateContext";
import DateSelector from "../components/ui/DateSelector";
import { useScopedRecords } from "../hooks/useScopedRecords";
import type { DbRecord, DbPriority, DbStatus } from "../types/prospect";
import { DB_PRIORITY_ORDER, DB_STATUS_LABELS } from "../types/prospect";

const DEFAULT_CENTER: [number, number] = [39.78, -89.65];
const DEFAULT_ZOOM = 11;

const tileUrl = (theme: string) =>
  `https://{s}.basemaps.cartocdn.com/${theme === "dark" ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png`;
const TILE_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>';

const PRIORITY_COLORS: Record<DbPriority, string> = {
  fire: "#ef4444",
  hot: "#f97316",
  warm: "#eab308",
  cold: "#3b82f6",
  dead: "#6b7280",
};

const PRIORITY_LABELS: Record<DbPriority, string> = {
  fire: "Fire",
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
  dead: "Dead",
};

const ROUTE_COLOR = "#3b82f6";

const DARK_POPUP_STYLES = `
  .leaflet-popup-content-wrapper {
    background: var(--c-surface) !important;
    color: var(--c-fg) !important;
    border: 1px solid var(--c-line) !important;
    border-radius: 8px !important;
    box-shadow: 0 4px 24px rgba(0,0,0,0.5) !important;
  }
  .leaflet-popup-tip {
    background: var(--c-surface) !important;
    border: 1px solid var(--c-line) !important;
    box-shadow: none !important;
  }
  .leaflet-popup-close-button {
    color: var(--c-fg-muted) !important;
  }
  .leaflet-popup-close-button:hover {
    color: var(--c-fg) !important;
  }
  .map-popup-link {
    color: var(--c-accent-fg);
    text-decoration: none;
  }
  .map-popup-link:hover {
    text-decoration: underline;
  }
  .leaflet-container {
    background: var(--c-page) !important;
  }
  .current-pos-marker {
    position: relative;
    width: 20px;
    height: 20px;
  }
  .current-pos-marker .dot {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 10px;
    height: 10px;
    background: #fff;
    border-radius: 50%;
    border: 2.5px solid #38bdf8;
    box-shadow: 0 0 0 1.5px rgba(56,189,248,0.5), 0 2px 6px rgba(0,0,0,0.6);
    z-index: 2;
  }
  .current-pos-marker .pulse-ring {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: rgba(56, 189, 248, 0.25);
    animation: pos-pulse 2s ease-out infinite;
    z-index: 1;
  }
  @keyframes pos-pulse {
    0%   { transform: translate(-50%, -50%) scale(1);   opacity: 0.7; }
    100% { transform: translate(-50%, -50%) scale(2.8); opacity: 0;   }
  }
  .route-number-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--c-accent);
    color: var(--c-accent-on);
    font-weight: 700;
    font-size: 13px;
    border: 2px solid #fff;
    box-shadow: 0 2px 6px rgba(0,0,0,0.4);
  }
`;

function FitBounds({ bounds }: { bounds: L.LatLngBoundsExpression | null }) {
  const map = useMap();
  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  }, [map, bounds]);
  return null;
}

const CURRENT_POS_ICON = L.divIcon({
  html: `<div class="current-pos-marker"><div class="pulse-ring"></div><div class="dot"></div></div>`,
  className: "",
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

function PanToLocation({
  pos,
  trigger,
}: {
  pos: { lat: number; lng: number } | null;
  trigger: number;
}) {
  const map = useMap();
  useEffect(() => {
    if (trigger > 0 && pos) {
      map.setView([pos.lat, pos.lng], Math.max(map.getZoom(), 14));
    }
    // trigger is intentionally the only dependency — fires on button press
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger]);
  return null;
}

function routeIcon(n: number): L.DivIcon {
  return L.divIcon({
    html: `<div class="route-number-icon">${n}</div>`,
    className: "",
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -16],
  });
}

interface FilterState {
  priorities: Set<DbPriority>;
  status: DbStatus | "all";
  area: string;
  showRoute: boolean;
}

function FilterPanel({
  filters,
  onChange,
  areas,
  statuses,
  visibleCount,
  totalCount,
}: {
  filters: FilterState;
  onChange: (f: FilterState) => void;
  areas: string[];
  statuses: DbStatus[];
  visibleCount: number;
  totalCount: number;
}) {
  const [open, setOpen] = useState(true);

  const togglePriority = (p: DbPriority) => {
    const next = new Set(filters.priorities);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    onChange({ ...filters, priorities: next });
  };

  return (
    <div className="absolute top-3 right-3 z-[1000]">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium
          bg-surface border border-line text-fg-2 hover:bg-accent-soft
          transition-colors shadow-lg"
      >
        <Filter size={14} />
        Filters
        {!open && (
          <span className="ml-1 text-accent-fg">{visibleCount}</span>
        )}
      </button>

      {open && (
        <div
          className="mt-2 w-64 rounded-xl bg-surface border border-line
            shadow-2xl p-4 space-y-4"
        >
          {/* Count */}
          <div className="text-xs text-fg-muted">
            Showing <span className="text-fg-strong font-semibold">{visibleCount}</span>{" "}
            of {totalCount} records
          </div>

          {/* Priority toggles */}
          <div>
            <div className="text-xs text-fg-subtle mb-2 uppercase tracking-wider font-medium">
              Priority
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DB_PRIORITY_ORDER.map((p) => {
                const active = filters.priorities.has(p);
                return (
                  <button
                    key={p}
                    onClick={() => togglePriority(p)}
                    className="px-2.5 py-1 rounded-full text-xs font-medium transition-all"
                    style={{
                      background: active ? `color-mix(in srgb, ${PRIORITY_COLORS[p]} 22%, var(--c-surface))` : "var(--c-page)",
                      color: active ? "var(--c-fg-strong)" : "var(--c-fg-subtle)",
                      border: `1px solid ${active ? PRIORITY_COLORS[p] : "var(--c-line)"}`,
                    }}
                  >
                    {PRIORITY_LABELS[p]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Status dropdown */}
          <div>
            <div className="text-xs text-fg-subtle mb-1.5 uppercase tracking-wider font-medium">
              Status
            </div>
            <div className="relative">
              <select
                value={filters.status}
                onChange={(e) =>
                  onChange({ ...filters, status: e.target.value as DbStatus | "all" })
                }
                className="w-full appearance-none bg-page border border-line rounded-lg
                  px-3 py-1.5 text-xs text-fg-2 focus:border-accent/50
                  focus:outline-none cursor-pointer"
              >
                <option value="all">All Statuses</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {DB_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={12}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none"
              />
            </div>
          </div>

          {/* Area dropdown */}
          <div>
            <div className="text-xs text-fg-subtle mb-1.5 uppercase tracking-wider font-medium">
              Area
            </div>
            <div className="relative">
              <select
                value={filters.area}
                onChange={(e) => onChange({ ...filters, area: e.target.value })}
                className="w-full appearance-none bg-page border border-line rounded-lg
                  px-3 py-1.5 text-xs text-fg-2 focus:border-accent/50
                  focus:outline-none cursor-pointer"
              >
                <option value="all">All Areas</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={12}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none"
              />
            </div>
          </div>

          {/* Route toggle */}
          <button
            onClick={() => onChange({ ...filters, showRoute: !filters.showRoute })}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-lg text-xs font-medium
              transition-colors border"
            style={{
              background: filters.showRoute ? "var(--c-accent-soft)" : "var(--c-page)",
              borderColor: filters.showRoute ? "var(--c-accent)" : "var(--c-line)",
              color: filters.showRoute ? "var(--c-accent-fg)" : "var(--c-fg-muted)",
            }}
          >
            {filters.showRoute ? <Eye size={14} /> : <EyeOff size={14} />}
            Route for selected day
            {filters.showRoute && (
              <Navigation size={12} className="ml-auto" />
            )}
          </button>

          {/* Reset */}
          <button
            onClick={() =>
              onChange({
                priorities: new Set(DB_PRIORITY_ORDER),
                status: "all",
                area: "all",
                showRoute: true,
              })
            }
            className="flex items-center gap-1.5 text-xs text-fg-subtle hover:text-fg-2
              transition-colors"
          >
            <RotateCcw size={12} />
            Reset filters
          </button>
        </div>
      )}
    </div>
  );
}

/** Escape text for interpolation into the popup HTML strings below (names/addresses are user data). */
function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function recordPopupHtml(rec: DbRecord): string {
  const phoneVal = rec.verifiedPhone || rec.scrapedPhone;
  const phone = phoneVal
    ? `<a href="tel:${esc(phoneVal)}" class="map-popup-link">${esc(phoneVal)}</a>`
    : "<span style='color:var(--c-fg-subtle)'>No phone</span>";
  const mapsQ = encodeURIComponent(`${rec.businessName} ${rec.address} ${rec.city}`);
  const stars = rec.rating > 0
    ? `<div style="font-size:12px;color:var(--c-warn-fg);margin-bottom:4px">${"★".repeat(Math.round(rec.rating))} ${rec.rating.toFixed(1)} <span style="color:var(--c-fg-muted)">${rec.reviews > 0 ? `(${rec.reviews})` : ""}</span></div>`
    : "";
  return `<div style="min-width:200px;font-family:system-ui,sans-serif;line-height:1.5">
    <div style="font-weight:700;font-size:14px;margin-bottom:4px">${esc(rec.businessName)}</div>
    <div style="font-size:12px;color:var(--c-fg-muted);margin-bottom:6px">${esc(rec.address)}, ${esc(rec.city)}</div>
    <div style="font-size:12px;margin-bottom:4px">${phone}</div>${stars}
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
      <span style="font-size:11px;padding:2px 8px;border-radius:9999px;background:color-mix(in srgb,${PRIORITY_COLORS[rec.priority]} 22%,var(--c-surface));border:1px solid ${PRIORITY_COLORS[rec.priority]};color:var(--c-fg-strong);font-weight:600">${PRIORITY_LABELS[rec.priority]}</span>
      <span style="font-size:11px;color:var(--c-fg-muted)">Score: ${rec.score}</span>
      <span style="font-size:11px;color:var(--c-fg-muted)">${DB_STATUS_LABELS[rec.status]}</span>
    </div>
    <a href="https://www.google.com/maps/search/?api=1&query=${mapsQ}" target="_blank" rel="noopener" class="map-popup-link" style="font-size:12px">Open in Maps &#8599;</a>
  </div>`;
}

/** Map of records, stops and route with layer filters. */
export default function MapPanel() {
  const { theme } = useTheme();
  const { canvassStops } = useProspects();
  const dbRecords = useScopedRecords();

  // Current GPS position for "you are here" marker
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number } | null>(null);
  const [panTrigger, setPanTrigger] = useState(0);

  useEffect(() => {
    if (!navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => setCurrentPos({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // Filter state
  const [filters, setFilters] = useState<FilterState>({
    priorities: new Set<DbPriority>(DB_PRIORITY_ORDER),
    status: "all",
    area: "all",
    showRoute: true,
  });

  // Derived: unique areas and statuses
  const areas = useMemo(() => {
    const set = new Set<string>();
    dbRecords.forEach((r) => {
      if (r.area) set.add(r.area);
    });
    return Array.from(set).sort();
  }, [dbRecords]);

  const statuses = useMemo(() => {
    const set = new Set<DbStatus>();
    dbRecords.forEach((r) => set.add(r.status));
    return Array.from(set);
  }, [dbRecords]);

  // Records with valid coordinates
  const geoRecords = useMemo(
    () => dbRecords.filter((r) => r.lat !== 0 && r.lng !== 0 && r.lat != null && r.lng != null),
    [dbRecords]
  );

  // Filtered records
  const visibleRecords = useMemo(() => {
    return geoRecords.filter((r) => {
      if (!filters.priorities.has(r.priority)) return false;
      if (filters.status !== "all" && r.status !== filters.status) return false;
      if (filters.area !== "all" && r.area !== filters.area) return false;
      return true;
    });
  }, [geoRecords, filters]);

  // Route stops for the selected planning date (sorted by priority field =
  // sort order). Shared with Canvass/Route via SelectedDateContext; falls
  // back to today when no provider is mounted.
  const { date: selectedDate, setDate: setSelectedDate } = useSelectedDate();
  const todayStops = useMemo(
    () =>
      canvassStops
        .filter((s) => s.date === selectedDate)
        .sort((a, b) => a.priority - b.priority),
    [canvassStops, selectedDate]
  );

  // Route coordinates for polyline — match stops to db records for lat/lng
  const routePoints = useMemo(() => {
    const dbMap = new Map<string, DbRecord>();
    dbRecords.forEach((r) => dbMap.set(r.id, r));
    return todayStops
      .map((stop) => {
        const rec = dbMap.get(stop.fromDbId);
        if (rec && rec.lat !== 0 && rec.lng !== 0) {
          return { stop, lat: rec.lat, lng: rec.lng };
        }
        return null;
      })
      .filter(Boolean) as { stop: (typeof todayStops)[number]; lat: number; lng: number }[];
  }, [todayStops, dbRecords]);

  // Bounds to fit
  const [boundsKey, setBoundsKey] = useState(0);
  const bounds = useMemo(() => {
    const points: [number, number][] = visibleRecords.map((r) => [r.lat, r.lng]);
    if (filters.showRoute) {
      routePoints.forEach((rp) => points.push([rp.lat, rp.lng]));
    }
    if (points.length < 2) return null;
    return L.latLngBounds(points.map(([lat, lng]) => L.latLng(lat, lng)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- boundsKey is a cache-buster, intentionally included
  }, [visibleRecords, routePoints, filters.showRoute, boundsKey]);

  // Trigger re-fit when filters change
  const handleFilterChange = useCallback(
    (f: FilterState) => {
      setFilters(f);
      setBoundsKey((k) => k + 1);
    },
    []
  );

  return (
    <div className="relative w-full h-full" style={{ minHeight: "100%" }}>
      {/* Inject dark popup styles */}
      <style>{DARK_POPUP_STYLES}</style>

      {/* Map */}
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        className="w-full h-full"
        style={{ height: "100%", minHeight: "600px", background: "var(--c-page)" }}
        zoomControl={false}
      >
        <TileLayer key={theme} url={tileUrl(theme)} attribution={TILE_ATTR} />

        {/* Auto-fit bounds */}
        <FitBounds bounds={bounds} />

        {/* Pan-to-location on button press */}
        <PanToLocation pos={currentPos} trigger={panTrigger} />

        {/* You are here */}
        {currentPos && (
          <Marker
            position={[currentPos.lat, currentPos.lng]}
            icon={CURRENT_POS_ICON}
            zIndexOffset={1000}
          />
        )}

        {/* Database record markers */}
        {visibleRecords.map((rec) => (
          <CircleMarker
            key={rec.id}
            center={[rec.lat, rec.lng]}
            radius={4 + (rec.score / 100) * 6}
            pathOptions={{
              color: PRIORITY_COLORS[rec.priority],
              fillColor: PRIORITY_COLORS[rec.priority],
              fillOpacity: 0.6,
              weight: 1.5,
            }}
          >
            <Popup>
              <div
                dangerouslySetInnerHTML={{ __html: recordPopupHtml(rec) }}
              />
            </Popup>
          </CircleMarker>
        ))}

        {/* Today's route polyline */}
        {filters.showRoute && routePoints.length >= 2 && (
          <Polyline
            positions={routePoints.map((rp) => [rp.lat, rp.lng])}
            pathOptions={{
              color: ROUTE_COLOR,
              weight: 3,
              opacity: 0.7,
              dashArray: "8 6",
            }}
          />
        )}

        {/* Route numbered markers */}
        {filters.showRoute &&
          routePoints.map((rp, i) => {
            const s = rp.stop;
            const html = `<div style="min-width:180px;font-family:system-ui,sans-serif;line-height:1.5">
              <div style="font-weight:700;font-size:14px;margin-bottom:4px">Stop #${i + 1}: ${esc(s.name)}</div>
              <div style="font-size:12px;color:var(--c-fg-muted);margin-bottom:4px">${esc(s.address)}, ${esc(s.city)}</div>
              ${s.phone ? `<div style="font-size:12px;margin-bottom:4px"><a href="tel:${esc(s.phone)}" class="map-popup-link">${esc(s.phone)}</a></div>` : ""}
              <span style="font-size:11px;padding:2px 8px;border-radius:9999px;background:var(--c-accent-soft);color:var(--c-accent-fg);font-weight:600">${esc(s.status.replace(/_/g, " "))}</span>
            </div>`;
            return (
              <Marker key={`route-${s.id}`} position={[rp.lat, rp.lng]} icon={routeIcon(i + 1)}>
                <Popup><div dangerouslySetInnerHTML={{ __html: html }} /></Popup>
              </Marker>
            );
          })}
      </MapContainer>

      {/* Filter panel overlay */}
      <FilterPanel
        filters={filters}
        onChange={handleFilterChange}
        areas={areas}
        statuses={statuses}
        visibleCount={visibleRecords.length}
        totalCount={geoRecords.length}
      />

      {/* Selected planning date — drives the route-stops layer */}
      <div className="absolute top-3 left-3 z-[1000] shadow-lg">
        <DateSelector value={selectedDate} onChange={setSelectedDate} label="Route" />
      </div>

      {/* Locate Me button */}
      <div className="absolute bottom-8 left-3 z-[1000]">
        <button
          onClick={() => { if (currentPos) setPanTrigger((t) => t + 1); }}
          title={currentPos ? "Pan to your location" : "Location unavailable"}
          className={`flex items-center justify-center w-9 h-9 rounded-lg shadow-lg border transition-colors
            ${currentPos
              ? "bg-surface border-line text-info-fg hover:bg-accent-soft hover:border-info/40"
              : "bg-surface border-line text-fg-subtle cursor-not-allowed"
            }`}
        >
          <LocateFixed size={16} />
        </button>
      </div>

      {/* Empty state */}
      {geoRecords.length === 0 && (
        <div
          className="absolute inset-0 flex items-center justify-center z-[999]
            pointer-events-none"
        >
          <div
            className="bg-surface border border-line rounded-xl px-8 py-6
              text-center shadow-2xl pointer-events-auto"
          >
            <div className="text-fg-muted text-sm mb-1">No geocoded records</div>
            <div className="text-fg-subtle text-xs">
              Import database records with lat/lng coordinates to see them on the map.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
