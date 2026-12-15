import { useMemo } from "react";
import { MapPin } from "lucide-react";
import { useGeocoder } from "../hooks/useGeocoder";
import type { DbRecord } from "../types/prospect";

// ---------------------------------------------------------------------------
import type { ToastFn } from "./dbShared";

export function GeocodingPanel({ records, geocoder, toast }: { records: DbRecord[]; geocoder: ReturnType<typeof useGeocoder>; toast: ToastFn }) {
  const missingCount = useMemo(
    () => records.filter((r) => !r.lat && !r.lng && (r.address || r.city)).length,
    [records],
  );
  const totalCoords = useMemo(() => records.filter((r) => r.lat && r.lng).length, [records]);

  if (missingCount === 0 && !geocoder.running) {
    return (
      <div className="bg-surface border border-line rounded-lg p-4">
        <div className="flex items-center gap-2">
          <MapPin size={16} className="text-ok-fg" />
          <span className="text-sm text-fg-2">
            All {totalCoords} records have coordinates
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
        <MapPin size={16} className="text-warn-fg" /> Geocoding
      </h3>
      <div className="bg-surface border border-line rounded-lg p-4 space-y-3">
        {geocoder.running ? (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-fg-2">
                Geocoding... {geocoder.done}/{geocoder.total}
              </span>
              <button
                onClick={() => { geocoder.cancel(); toast("info", "Geocoding cancelled"); }}
                className="px-3 py-1 rounded bg-danger text-xs text-danger-on hover:bg-danger-strong"
              >
                Cancel
              </button>
            </div>
            <div className="w-full bg-page rounded-full h-2">
              <div
                className="bg-accent h-2 rounded-full transition-all duration-300"
                style={{ width: `${geocoder.total > 0 ? (geocoder.done / geocoder.total) * 100 : 0}%` }}
              />
            </div>
            <div className="flex gap-4 text-xs text-fg-muted">
              <span className="text-ok-fg">{geocoder.found} found</span>
              <span className="text-danger-fg">{geocoder.failed} failed</span>
            </div>
          </>
        ) : (
          <>
            <div className="text-sm text-fg-2">
              <span className="text-warn-fg font-medium">{missingCount}</span> records missing coordinates
              {totalCoords > 0 && (
                <span className="text-fg-subtle ml-1">({totalCoords} already geocoded)</span>
              )}
            </div>
            <p className="text-xs text-fg-subtle">
              Uses OpenStreetMap Nominatim — ~1 record/sec due to rate limits.
              {missingCount > 60 && ` Estimated: ~${Math.ceil(missingCount / 60)} min.`}
            </p>
            <button
              onClick={async () => {
                const found = await geocoder.geocodeRecords(records);
                geocoder.reset();
                toast("success", `Geocoded ${found} of ${missingCount} records`);
              }}
              className="w-full py-2 rounded-lg bg-warn text-sm text-warn-on font-medium hover:bg-warn-strong transition-colors flex items-center justify-center gap-2"
            >
              <MapPin size={14} /> Geocode {missingCount} Records
            </button>
            {geocoder.done > 0 && !geocoder.running && (
              <div className="text-xs text-fg-muted">
                Last run: {geocoder.found} found, {geocoder.failed} failed
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
