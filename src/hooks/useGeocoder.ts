/**
 * Hook for batch-geocoding DbRecords that are missing lat/lng.
 * Uses Nominatim (free, no API key) with 1s rate limiting.
 */

import { useState, useCallback, useRef } from "react";
import { geocode } from "../lib/geocode";
import type { DbRecord } from "../types/prospect";

export interface GeocoderState {
  /** Currently running? */
  running: boolean;
  /** How many have been processed so far */
  done: number;
  /** Total that need geocoding */
  total: number;
  /** How many successfully got coordinates */
  found: number;
  /** How many failed / returned no result */
  failed: number;
}

const INITIAL: GeocoderState = { running: false, done: 0, total: 0, found: 0, failed: 0 };

export function useGeocoder(
  dispatch: React.Dispatch<{ type: "BATCH_UPDATE_DB_COORDS"; updates: { id: string; lat: number; lng: number }[] }>,
) {
  const [state, setState] = useState<GeocoderState>(INITIAL);
  const abortRef = useRef(false);

  const geocodeRecords = useCallback(async (records: DbRecord[]) => {
    const missing = records.filter((r) => !r.lat && !r.lng && (r.address || r.city));
    if (missing.length === 0) return 0;

    abortRef.current = false;
    setState({ running: true, done: 0, total: missing.length, found: 0, failed: 0 });

    const updates: { id: string; lat: number; lng: number }[] = [];
    let found = 0;
    let failed = 0;

    for (let i = 0; i < missing.length; i++) {
      if (abortRef.current) break;

      const r = missing[i];
      const addr = [r.address, r.city, r.zip].filter(Boolean).join(", ");
      const result = await geocode(addr);

      if (result) {
        updates.push({ id: r.id, lat: result.lat, lng: result.lng });
        found++;
      } else {
        failed++;
      }

      setState({ running: true, done: i + 1, total: missing.length, found, failed });

      // Batch dispatch every 10 results for responsiveness
      if (updates.length >= 10) {
        dispatch({ type: "BATCH_UPDATE_DB_COORDS", updates: [...updates] });
        updates.length = 0;
      }

      // Rate limit — 1s between calls (Nominatim policy)
      if (i < missing.length - 1 && !abortRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 1100));
      }
    }

    // Flush remaining updates
    if (updates.length > 0) {
      dispatch({ type: "BATCH_UPDATE_DB_COORDS", updates });
    }

    setState((s) => ({ ...s, running: false }));
    return found;
  }, [dispatch]);

  const cancel = useCallback(() => {
    abortRef.current = true;
  }, []);

  const reset = useCallback(() => {
    setState(INITIAL);
  }, []);

  return { ...state, geocodeRecords, cancel, reset };
}
