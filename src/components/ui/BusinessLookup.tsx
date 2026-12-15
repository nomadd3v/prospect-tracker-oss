// Name-and-city place search that returns candidate businesses to pick from.
import { useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Search } from "lucide-react";
import { availableProviders, lookupPlace, type PlaceCandidate } from "../../lib/placeLookup";

export type { PlaceCandidate } from "../../lib/placeLookup";

interface Props {
  /** Business name as typed in the form. */
  name: string;
  /** City as typed in the form (optional — falls back to defaultArea). */
  city?: string;
  /** Area appended to the query when no city is set. */
  defaultArea?: string;
  onPick: (candidate: PlaceCandidate) => void;
  /** Extra classes for the trigger button (size/spacing). */
  className?: string;
  /** Compact icon-only trigger; label still available to assistive tech. */
  compact?: boolean;
}

const MIN_CHARS = 3;
const DEFAULT_AREA = "Springfield IL";

/**
 * "Look up" button + candidate picker. Self-contained: queries Outscraper (or
 * Nominatim fallback) for one business and hands the chosen candidate back to
 * the form via onPick. No global state.
 */
export default function BusinessLookup({
  name,
  city,
  defaultArea = DEFAULT_AREA,
  onPick,
  className = "",
  compact = false,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [candidates, setCandidates] = useState<PlaceCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const trimmed = name.trim();
  const disabled = trimmed.length < MIN_CHARS || loading;

  // Reset results when the name changes so a stale list never fills a new entry.
  useEffect(() => {
    setCandidates(null);
    setError(null);
  }, [trimmed]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!candidates) return;
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setCandidates(null);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [candidates]);

  async function run() {
    if (disabled) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    setCandidates(null);
    const area = city?.trim() || defaultArea;
    try {
      const hits = await lookupPlace(`${trimmed} ${area}`.trim(), { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setCandidates(hits);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Lookup failed.");
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }

  function pick(c: PlaceCandidate) {
    onPick(c);
    setCandidates(null);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => void run()}
        disabled={disabled}
        aria-label="Look up business"
        title="Look up address, phone and website"
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-page text-xs text-fg-2 hover:bg-raised hover:text-fg-strong disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
          compact ? "px-2 py-2" : "px-3 py-2"
        } ${className}`}
      >
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Search className="w-3.5 h-3.5 text-accent-fg" />
        )}
        {!compact && <span>{loading ? "Looking up…" : "Look up"}</span>}
      </button>

      {error && (
        <p role="alert" className="absolute left-0 mt-1 text-[11px] text-danger-fg whitespace-nowrap">
          {error}
        </p>
      )}

      {candidates && !error && (
        <div className="absolute z-40 right-0 mt-1 w-72 sm:w-80 max-w-[90vw] bg-page border border-line-strong rounded-lg shadow-xl overflow-hidden">
          {candidates.length === 0 ? (
            <div className="px-3 py-2 text-xs text-fg-subtle">
              No match
              {availableProviders().length === 1 && (
                <span className="block mt-1 text-warn-fg">
                  Only the free map index was searched. Google lookups are not set up yet (needs a Google Places key on the server, or a Google Places / Outscraper key in Settings).
                </span>
              )}
            </div>
          ) : (
            <ul role="listbox" aria-label="Business matches">
              {candidates.map((c, i) => {
                const line2 = [c.street, c.city].filter(Boolean).join(", ");
                return (
                  <li key={`${c.placeId ?? c.name}-${i}`} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(c)}
                      className="w-full text-left px-3 py-2 text-xs flex items-start gap-2 border-b border-line last:border-b-0 text-fg-2 hover:bg-raised hover:text-fg-strong"
                    >
                      <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-accent-fg" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-fg-strong truncate">{c.name}</span>
                        {(line2 || c.phone) && (
                          <span className="block text-fg-subtle truncate">
                            {[line2, c.phone].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
