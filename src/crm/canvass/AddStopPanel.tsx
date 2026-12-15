// "Add Stop" panel, used by CanvassTab. Self-contained: owns its own data
// via useProspects/useToast. Field/EMPTY_FORM are colocated here since this
// panel is their only consumer.

import { useState, useMemo, useEffect, useRef } from "react";
import { Plus, AlertCircle, Crosshair, Loader2 } from "lucide-react";
import { useProspects } from "../../store/ProspectStore";
import { useToast } from "../../components/ui/Toast";
import AddressInput from "../../components/ui/AddressInput";
import BusinessLookup, { type PlaceCandidate } from "../../components/ui/BusinessLookup";
import { lookupPlace } from "../../lib/placeLookup";
import { reverseGeocode } from "../../lib/geocode";
import { TODAY } from "./shared";
import { useSelectedDate } from "../../store/SelectedDateContext";

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-xs text-fg-subtle mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
      />
    </div>
  );
}

const EMPTY_FORM = {
  name: "",
  address: "",
  city: "",
  state: "",
  zip: "",
  phone: "",
  email: "",
  website: "",
  notes: "",
  date: TODAY,
  lat: undefined as number | undefined,
  lng: undefined as number | undefined,
  menuLink: "",
  openTime: "",
  closeTime: "",
  fromDbId: undefined as string | undefined,
};

/** Form for adding a canvass stop by hand. */
export default function AddStopPanel() {
  const { dispatch, canvassStops, dbRecords } = useProspects();
  const { toast } = useToast();
  // New stops default to the shared selected planning date (desk) / today (field).
  const { date: selectedDate } = useSelectedDate();
  const [form, setForm] = useState({ ...EMPTY_FORM, date: selectedDate });
  // debouncedQuery drives the search so we don't filter on every keystroke
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [dupError, setDupError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Live Places as-you-type lookup -- separate cadence from the local-db
  // search above (350ms / 3 chars vs 300ms / 2 chars, per the field-capture
  // brief), biased toward the current GPS fix when one is set.
  const [placeResults, setPlaceResults] = useState<PlaceCandidate[]>([]);
  const [placeLoading, setPlaceLoading] = useState(false);
  const placeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const placeAbortRef = useRef<AbortController | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  // Debounce: update debouncedQuery 300ms after name changes
  useEffect(() => {
    const query = form.name.trim();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.length < 2 || form.fromDbId) {
      // Clear from a timer callback, not the effect body (react-hooks/set-state-in-effect).
      debounceRef.current = setTimeout(() => setDebouncedQuery(""), 0);
      return () => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
      };
    }
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [form.name, form.fromDbId]);

  // Live Places lookup: 350ms debounce, 3+ chars. Cancels any in-flight
  // request the moment the user types again.
  useEffect(() => {
    const query = form.name.trim();
    if (placeDebounceRef.current) clearTimeout(placeDebounceRef.current);
    placeAbortRef.current?.abort();
    if (query.length < 3 || form.fromDbId) {
      placeDebounceRef.current = setTimeout(() => {
        setPlaceResults([]);
        setPlaceLoading(false);
      }, 0);
      return () => {
        if (placeDebounceRef.current) clearTimeout(placeDebounceRef.current);
      };
    }
    placeDebounceRef.current = setTimeout(() => {
      const ctrl = new AbortController();
      placeAbortRef.current = ctrl;
      setPlaceLoading(true);
      const area = form.city.trim() || undefined;
      const near =
        form.lat !== undefined && form.lng !== undefined ? { lat: form.lat, lng: form.lng } : undefined;
      lookupPlace(area ? `${query} ${area}` : query, { signal: ctrl.signal, near, limit: 5 })
        .then((hits) => {
          if (ctrl.signal.aborted) return;
          setPlaceResults(hits);
        })
        .catch((e) => {
          if ((e as Error)?.name === "AbortError") return;
          setPlaceResults([]);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPlaceLoading(false);
        });
    }, 350);
    return () => {
      if (placeDebounceRef.current) clearTimeout(placeDebounceRef.current);
    };
  }, [form.name, form.fromDbId, form.city, form.lat, form.lng]);

  // Derive search results from debouncedQuery (no setState in effect body)
  const searchResults = useMemo(() => {
    if (!debouncedQuery) return [] as import("../../types/prospect").DbRecord[];
    const lower = debouncedQuery.toLowerCase();
    return dbRecords
      .filter((r) => !r.inactive && r.businessName.toLowerCase().includes(lower))
      .slice(0, 6);
  }, [debouncedQuery, dbRecords]);

  // The dropdown is open whenever there are results, until the user closes
  // it; a new result set re-opens it (closed state is tied to the result
  // identity, so no setState-in-effect is needed).
  const [closedFor, setClosedFor] = useState<{ s: unknown; p: unknown } | null>(null);
  const dropdownOpen =
    (searchResults.length > 0 || placeResults.length > 0) &&
    !(closedFor && closedFor.s === searchResults && closedFor.p === placeResults);
  const setDropdownOpen = (open: boolean) => {
    if (!open) setClosedFor({ s: searchResults, p: placeResults });
  };

  function handleNameChange(v: string) {
    setForm((p) => ({
      ...p,
      name: v,
      // Clear db link when the user manually edits the name after selecting a record
      fromDbId: p.fromDbId ? undefined : p.fromDbId,
    }));
    setDupError(null);
  }

  function handleSelectRecord(record: import("../../types/prospect").DbRecord) {
    setForm((p) => ({
      ...p,
      name: record.businessName,
      address: record.address || p.address,
      city: record.city || p.city,
      zip: record.zip || p.zip,
      phone: record.verifiedPhone || record.scrapedPhone || p.phone,
      email: record.verifiedEmail || record.scrapedEmail || p.email,
      website: record.website || p.website,
      fromDbId: record.id,
    }));
    setDropdownOpen(false);
    setDebouncedQuery(""); // clears derived searchResults
    setDupError(null);
  }

  function handlePlacePick(c: PlaceCandidate) {
    // Replace address/contact-channel fields with the looked-up values; keep
    // anything the lookup doesn't know (email, notes, hours, date).
    const linked = c.placeId && dbRecords.some((r) => r.id === c.placeId) ? c.placeId : undefined;
    setForm((p) => ({
      ...p,
      name: c.name || p.name,
      address: c.street || p.address,
      city: c.city || p.city,
      state: c.state || p.state,
      zip: c.zip || p.zip,
      phone: c.phone || p.phone,
      website: c.website || p.website,
      lat: c.lat ?? p.lat,
      lng: c.lng ?? p.lng,
      fromDbId: linked,
    }));
    setDropdownOpen(false);
    setDebouncedQuery("");
    setDupError(null);
  }

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      toast("error", "Geolocation not available in this browser");
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setForm((p) => ({ ...p, lat: latitude, lng: longitude }));
        toast("success", "Location set");
        reverseGeocode(latitude, longitude)
          .then((r) => {
            if (!r) return;
            setForm((p) => ({
              ...p,
              city: p.city.trim() ? p.city : r.city,
              state: p.state.trim() ? p.state : r.state,
              zip: p.zip.trim() ? p.zip : r.zip,
            }));
          })
          .finally(() => setGpsLoading(false));
      },
      (err) => {
        setGpsLoading(false);
        toast("error", err.message || "Could not get your location");
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  function handleNameBlur() {
    // Delay closing so click-on-result fires first
    setTimeout(() => setDropdownOpen(false), 150);
  }

  function handleNameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setDropdownOpen(false);
    }
  }

  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));

  function handleSubmit() {
    if (!form.name.trim()) {
      toast("error", "Business name is required");
      return;
    }

    // fromDbId duplicate check — only when a record was selected
    if (form.fromDbId) {
      const dbDuplicate = canvassStops.find(
        (s) => s.fromDbId === form.fromDbId && s.date === form.date,
      );
      if (dbDuplicate) {
        setDupError("Already in queue for today");
        return;
      }
    }

    // Duplicate detection — check by name (case-insensitive)
    const nameLower = form.name.trim().toLowerCase();
    const duplicate = canvassStops.find((s) => s.name.toLowerCase() === nameLower);
    if (duplicate) {
      toast("warning", `"${duplicate.name}" is already in canvass (${duplicate.date})`);
      return;
    }

    dispatch({
      type: "ADD_STOP",
      stop: {
        name: form.name.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        state: form.state.trim(),
        zip: form.zip.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        website: form.website.trim(),
        status: "not_visited",
        date: form.date,
        priority: 999,
        notes: form.notes.trim(),
        followUpDate: "",
        fromDbId: form.fromDbId ?? "",
        lat: form.lat,
        lng: form.lng,
        menuLink: form.menuLink.trim() || undefined,
        openTime: form.openTime || undefined,
        closeTime: form.closeTime || undefined,
      },
    });
    toast("success", `${form.name} added to queue`);
    setForm({ ...EMPTY_FORM, date: selectedDate });
    setDupError(null);
  }

  return (
    <div className="max-w-lg">
      <div className="bg-surface border border-line rounded-xl p-4 sm:p-6 space-y-4">
        <h3 className="text-sm font-semibold text-fg-strong flex items-center gap-2">
          <Plus size={16} className="text-accent-fg" />
          Add Canvass Stop
        </h3>

        {/* Business Name with typeahead */}
        <div className="relative">
          <label className="block text-xs text-fg-subtle mb-1">Business Name *</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.name}
              onChange={(e) => handleNameChange(e.target.value)}
              onBlur={handleNameBlur}
              onKeyDown={handleNameKeyDown}
              placeholder="e.g. Joe's Pizza"
              className="flex-1 min-w-0 bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
            />
            <BusinessLookup name={form.name} city={form.city} onPick={handlePlacePick} className="shrink-0" />
          </div>
          {dupError && (
            <p className="text-xs text-danger-fg mt-1 flex items-center gap-1">
              <AlertCircle size={12} />
              {dupError}
            </p>
          )}
          {dropdownOpen && (searchResults.length > 0 || placeResults.length > 0 || placeLoading) && (
            <div className="absolute z-30 left-0 right-0 mt-1 rounded-lg border border-line-strong bg-sunk shadow-xl overflow-hidden max-h-80 overflow-y-auto">
              {searchResults.length > 0 && (
                <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-fg-subtle bg-sunk">
                  In your database
                </div>
              )}
              {searchResults.map((record) => {
                const alreadyInQueue = canvassStops.some(
                  (s) => s.fromDbId === record.id && s.date === form.date,
                );
                return (
                  <button
                    key={record.id}
                    type="button"
                    onMouseDown={(e) => {
                      // Prevent blur from firing before click
                      e.preventDefault();
                      handleSelectRecord(record);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 text-left hover:bg-accent-soft transition-colors border-b border-line last:border-b-0"
                  >
                    <div className="min-w-0">
                      <span className="block text-sm font-semibold text-fg-strong truncate">
                        {record.businessName}
                      </span>
                      {record.city && (
                        <span className="block text-xs text-fg-subtle truncate">
                          {record.city}
                        </span>
                      )}
                    </div>
                    {alreadyInQueue && (
                      <span className="ml-2 shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-warn-soft text-warn-fg font-medium">
                        Already in queue
                      </span>
                    )}
                  </button>
                );
              })}
              {(placeResults.length > 0 || placeLoading) && (
                <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-fg-subtle bg-sunk flex items-center gap-1.5">
                  Places
                  {placeLoading && <Loader2 size={10} className="animate-spin" />}
                </div>
              )}
              {placeResults.map((c, i) => (
                <button
                  key={`${c.placeId ?? c.name}-${i}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePlacePick(c);
                  }}
                  className="w-full flex items-start gap-2 px-3 py-2.5 text-left hover:bg-accent-soft transition-colors border-b border-line last:border-b-0"
                >
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-fg-strong truncate">{c.name}</span>
                    {(c.street || c.city) && (
                      <span className="block text-xs text-fg-subtle truncate">
                        {[c.street, c.city].filter(Boolean).join(", ")}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs text-fg-subtle">Address</label>
            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={gpsLoading}
              className="inline-flex items-center gap-1 text-[11px] text-accent-fg hover:text-accent-fg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {gpsLoading ? <Loader2 size={12} className="animate-spin" /> : <Crosshair size={12} />}
              Use my location
            </button>
          </div>
          <AddressInput
            className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
            value={form.address}
            onChange={(v) => set("address", v)}
            onSelect={(s) => {
              setForm((f) => ({
                ...f,
                address: s.street,
                city: s.city || f.city,
                state: s.state || f.state,
                zip: s.zip || f.zip,
                lat: s.lat,
                lng: s.lng,
              }));
            }}
            placeholder="123 Main St"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="City" value={form.city} onChange={(v) => set("city", v)} />
          <Field label="State" value={form.state} onChange={(v) => set("state", v)} />
          <Field label="Zip" value={form.zip} onChange={(v) => set("zip", v)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Phone" value={form.phone} onChange={(v) => set("phone", v)} />
          <Field label="Email" value={form.email} onChange={(v) => set("email", v)} />
        </div>
        <Field label="Website" value={form.website} onChange={(v) => set("website", v)} />
        <Field label="Date" value={form.date} onChange={(v) => set("date", v)} type="date" />
        <div>
          <label className="block text-xs text-fg-subtle mb-1">Notes</label>
          <textarea
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            rows={3}
            placeholder="Any initial observations..."
            className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg resize-none placeholder:text-fg-subtle"
          />
        </div>

        <details className="group">
          <summary className="cursor-pointer text-xs text-fg-subtle hover:text-fg-2 transition-colors select-none list-none flex items-center gap-1">
            <span className="group-open:rotate-90 inline-block transition-transform">▶</span>
            More fields
          </summary>
          <div className="space-y-3 mt-3">
            <Field label="Menu URL" value={form.menuLink} onChange={(v) => set("menuLink", v)} placeholder="Menu URL" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-fg-subtle mb-1">Opens</label>
                <input
                  type="time"
                  value={form.openTime}
                  onChange={(e) => set("openTime", e.target.value)}
                  className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
                />
              </div>
              <div>
                <label className="block text-xs text-fg-subtle mb-1">Closes</label>
                <input
                  type="time"
                  value={form.closeTime}
                  onChange={(e) => set("closeTime", e.target.value)}
                  className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
                />
              </div>
            </div>
          </div>
        </details>

        <button
          onClick={handleSubmit}
          className="w-full py-2.5 text-sm font-medium bg-accent hover:bg-accent-strong text-accent-on rounded-lg transition-colors"
        >
          Add to Queue
        </button>
      </div>
    </div>
  );
}
