// Review-pane place search: a name-only voice memo (no photo, no GPS) cannot say
// WHICH business it was, so "Add as new stop" would land bare. One box, prefilled with the extracted name,
// searches your stops, the database, and Google; the host routes the pick
// (resolvePlacePick) to the existing record or a Google-filled new stop.

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Loader2, MapPin, Database, Globe } from "lucide-react";
import { lookupPlace, type PlaceCandidate } from "../lib/placeLookup";
import { nameSimilarity } from "../lib/transcriptMatch";
import { dbRecordToPlace } from "../lib/visitApply";
import { localTodayStr } from "../lib/date";
import type { CanvassStop, DbRecord } from "../types/prospect";

const DEFAULT_AREA = "Springfield IL";

function matches(q: string, name: string, city: string): boolean {
  return `${name} ${city}`.toLowerCase().includes(q.toLowerCase()) || nameSimilarity(q, name) >= 0.6;
}

/** Searches stops, the database and Google for the business a memo is about. */
export default function PlaceSearch({
  initialQuery,
  city,
  near,
  stops,
  dbRecords,
  showStops = true,
  onPickStop,
  onPickPlace,
}: {
  initialQuery: string;
  city?: string;
  near?: { lat: number; lng: number } | null;
  stops: readonly CanvassStop[];
  dbRecords: readonly DbRecord[];
  /** Hide the "Your stops" group (e.g. when linking an already-chosen stop). */
  showStops?: boolean;
  onPickStop: (stop: CanvassStop) => void;
  onPickPlace: (place: PlaceCandidate) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [google, setGoogle] = useState<PlaceCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const q = query.trim();

  const stopHits = useMemo(() => {
    if (!showStops) return [];
    const today = localTodayStr();
    return (q ? stops.filter((s) => matches(q, s.name, s.city)) : stops.filter((s) => s.date === today)).slice(0, 6);
  }, [q, stops, showStops]);

  const dbHits = useMemo(
    () => (q.length < 2 ? [] : dbRecords.filter((r) => !r.inactive && matches(q, r.businessName, r.city)).slice(0, 4)),
    [q, dbRecords],
  );

  // Google: 350ms debounce, 3+ chars, abort on every keystroke (AddStopPanel's cadence).
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
    if (q.length < 3) return;
    timer.current = setTimeout(() => {
      const ctrl = new AbortController();
      abort.current = ctrl;
      setLoading(true);
      lookupPlace(`${q} ${city?.trim() || DEFAULT_AREA}`, { signal: ctrl.signal, near: near ?? undefined, limit: 5 })
        .then((hits) => { if (!ctrl.signal.aborted) setGoogle(hits); })
        .catch(() => { if (!ctrl.signal.aborted) setGoogle([]); })
        .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    }, 350);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q, city, near]);

  useEffect(() => () => abort.current?.abort(), []);

  // Short queries hide stale Google hits instead of clearing state in the effect.
  const googleHits = q.length >= 3 ? google : [];
  const busy = loading && q.length >= 3;

  const row = "w-full flex items-center gap-2 text-left px-3 py-2 text-sm text-fg-2 hover:bg-raised rounded-lg transition-colors";

  return (
    <div className="space-y-2" data-testid="place-search">
      <div className="flex items-center gap-2 bg-page border border-line rounded-lg px-3 py-2">
        {busy ? <Loader2 size={14} className="text-fg-subtle animate-spin" /> : <Search size={14} className="text-fg-subtle" />}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Business name — stops, database, Google…"
          aria-label="Find the business"
          className="flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle outline-none"
        />
      </div>
      <div className="space-y-1 max-h-72 overflow-y-auto">
        {stopHits.length > 0 && <div className="px-1 text-[10px] uppercase tracking-wider text-fg-subtle">Your stops</div>}
        {stopHits.map((s) => (
          <button key={s.id} onClick={() => onPickStop(s)} className={row}>
            <MapPin size={13} className="text-accent-fg shrink-0" />
            <span className="flex-1 min-w-0 truncate">{s.name}<span className="text-fg-subtle"> · {s.city || "—"} · {s.date}</span></span>
          </button>
        ))}
        {dbHits.length > 0 && <div className="px-1 pt-1 text-[10px] uppercase tracking-wider text-fg-subtle">Database</div>}
        {dbHits.map((r) => (
          <button key={r.id} onClick={() => onPickPlace(dbRecordToPlace(r))} className={row}>
            <Database size={13} className="text-alt-fg shrink-0" />
            <span className="flex-1 min-w-0 truncate">{r.businessName}<span className="text-fg-subtle"> · {r.address || r.city || "—"}</span></span>
          </button>
        ))}
        {googleHits.length > 0 && <div className="px-1 pt-1 text-[10px] uppercase tracking-wider text-fg-subtle">Google</div>}
        {googleHits.map((c, i) => (
          <button key={`${c.placeId ?? c.name}-${i}`} onClick={() => onPickPlace(c)} className={row}>
            <Globe size={13} className="text-ok-fg shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block truncate text-fg">{c.name}</span>
              {(c.street || c.city) && <span className="block truncate text-[11px] text-fg-subtle">{[c.street, c.city].filter(Boolean).join(", ")}</span>}
            </span>
          </button>
        ))}
        {!busy && q.length >= 3 && stopHits.length + dbHits.length + googleHits.length === 0 && (
          <div className="px-3 py-2 text-xs text-fg-subtle">Nothing found — try a shorter name.</div>
        )}
      </div>
    </div>
  );
}
