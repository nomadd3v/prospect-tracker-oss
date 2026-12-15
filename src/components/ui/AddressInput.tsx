// Address field with geocoder suggestions.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, MapPin } from "lucide-react";

export interface AddressSuggestion {
  label: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  lat: number;
  lng: number;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSelect?: (suggestion: AddressSuggestion) => void;
  placeholder?: string;
  className?: string;
  proximity?: { lat: number; lng: number };
  disabled?: boolean;
}

interface PhotonFeature {
  properties: {
    housenumber?: string;
    street?: string;
    name?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    postcode?: string;
    countrycode?: string;
    type?: string;
  };
  geometry: { coordinates: [number, number] };
}

const _cache = new Map<string, AddressSuggestion[]>();
const DEBOUNCE_MS = 300;
const MIN_CHARS = 3;

function featureToSuggestion(f: PhotonFeature): AddressSuggestion {
  const p = f.properties;
  const [lng, lat] = f.geometry.coordinates;
  const streetLine = [p.housenumber, p.street || p.name].filter(Boolean).join(" ") || p.name || "";
  const city = p.city || p.district || p.county || "";
  const state = p.state || "";
  const zip = p.postcode || "";
  const label = [streetLine, city, [state, zip].filter(Boolean).join(" ").trim()].filter(Boolean).join(", ");
  return { label, street: streetLine, city, state, zip, lat, lng };
}

export default function AddressInput({
  value,
  onChange,
  onSelect,
  placeholder,
  className,
  proximity,
  disabled,
}: Props) {
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const justPickedRef = useRef(false);

  const fetchSuggestions = useCallback(
    async (q: string) => {
      if (q.length < MIN_CHARS) {
        setSuggestions([]);
        return;
      }
      const cached = _cache.get(q);
      if (cached) {
        setSuggestions(cached);
        return;
      }
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const params = new URLSearchParams({ q, limit: "6", lang: "en" });
        if (proximity) {
          params.set("lat", String(proximity.lat));
          params.set("lon", String(proximity.lng));
        }
        const res = await fetch(`https://photon.komoot.io/api/?${params}`, {
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`photon ${res.status}`);
        const data = (await res.json()) as { features: PhotonFeature[] };
        const list = data.features
          .filter((f) => !f.properties.countrycode || f.properties.countrycode === "US")
          .map(featureToSuggestion)
          .filter((s) => s.label);
        _cache.set(q, list);
        setSuggestions(list);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setSuggestions([]);
      } finally {
        setLoading(false);
      }
    },
    [proximity],
  );

  useEffect(() => {
    if (disabled) return;
    if (justPickedRef.current) {
      justPickedRef.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = value.trim();
    if (q.length < MIN_CHARS) {
      setSuggestions([]);
      return;
    }
    debounceRef.current = setTimeout(() => {
      void fetchSuggestions(q);
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, disabled, fetchSuggestions]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function handlePick(s: AddressSuggestion) {
    justPickedRef.current = true;
    onChange(s.label);
    onSelect?.(s);
    setOpen(false);
    setHighlight(-1);
    setSuggestions([]);
  }

  function handleKey(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || !suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => (h + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (h <= 0 ? suggestions.length - 1 : h - 1));
    } else if (e.key === "Enter" && highlight >= 0) {
      e.preventDefault();
      handlePick(suggestions[highlight]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const showDropdown = open && !disabled && (suggestions.length > 0 || loading);

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onFocus={() => {
          if (suggestions.length) setOpen(true);
        }}
        onKeyDown={handleKey}
        disabled={disabled}
        className={className}
        autoComplete="off"
      />
      {showDropdown && (
        <div className="absolute z-40 left-0 right-0 mt-1 bg-page border border-line-strong rounded-lg shadow-xl max-h-64 overflow-y-auto">
          {loading && suggestions.length === 0 && (
            <div className="px-3 py-2 text-xs text-fg-subtle flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Searching…
            </div>
          )}
          {suggestions.map((s, i) => (
            <button
              key={`${s.label}-${i}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handlePick(s);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={`w-full text-left px-3 py-2 text-xs flex items-start gap-2 border-b border-line last:border-b-0 ${
                i === highlight ? "bg-raised text-fg-strong" : "text-fg-2 hover:bg-raised"
              }`}
            >
              <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-accent-fg" />
              <span className="truncate">{s.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
