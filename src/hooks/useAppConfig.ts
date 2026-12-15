/**
 * useAppConfig — thin hook for app_config (singleton row, id=1).
 *
 * Reads on mount, exposes typed fields, debounces writes 500ms so rapid UI
 * interactions (slider drags, typing) coalesce into one upsert.
 *
 * Offline-safe: falls back to in-memory state when Supabase is unavailable.
 * No localStorage usage — state lives in Supabase per the device-switching design.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { getSupabase } from "../lib/supabase";
import type { AppConfigRow } from "../lib/supabase";
import { setRepFeatures, getRepFeatures } from "./repFeaturesStore";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EndpointChoice = "gps" | "home" | "work" | "custom" | "none";

export interface AppConfig {
  rxlStartChoice: EndpointChoice;
  rxlEndChoice: EndpointChoice;
  rxlHomeAddr: string;
  rxlWorkAddr: string;
  fillNearCount: number;
  fillNearRadius: number;
  repFeatures: string[];
}

const DEFAULTS: AppConfig = {
  rxlStartChoice: "gps",
  rxlEndChoice: "none",
  rxlHomeAddr: "",
  rxlWorkAddr: "",
  fillNearCount: 8,
  fillNearRadius: 3,
  repFeatures: [],
};

const DEBOUNCE_MS = 500;

// ---------------------------------------------------------------------------
// Row conversion
// ---------------------------------------------------------------------------

function rowToConfig(row: AppConfigRow): AppConfig {
  return {
    rxlStartChoice: (row.rxl_start_choice as EndpointChoice) || DEFAULTS.rxlStartChoice,
    rxlEndChoice: (row.rxl_end_choice as EndpointChoice) || DEFAULTS.rxlEndChoice,
    rxlHomeAddr: row.rxl_home_addr || "",
    rxlWorkAddr: row.rxl_work_addr || "",
    fillNearCount: row.fill_near_count ?? DEFAULTS.fillNearCount,
    fillNearRadius: row.fill_near_radius ?? DEFAULTS.fillNearRadius,
    repFeatures: row.rep_features ?? [],
  };
}

function configToRow(cfg: AppConfig): Omit<AppConfigRow, "updated_at"> {
  return {
    id: 1,
    rxl_start_choice: cfg.rxlStartChoice,
    rxl_end_choice: cfg.rxlEndChoice,
    rxl_home_addr: cfg.rxlHomeAddr,
    rxl_work_addr: cfg.rxlWorkAddr,
    fill_near_count: cfg.fillNearCount,
    fill_near_radius: cfg.fillNearRadius,
    rep_features: cfg.repFeatures,
  };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface UseAppConfigReturn {
  config: AppConfig;
  loading: boolean;
  update: (patch: Partial<AppConfig>) => void;
}

export function useAppConfig(): UseAppConfigReturn {
  const [config, setConfig] = useState<AppConfig>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const pendingRef = useRef<AppConfig | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load on mount
  useEffect(() => {
    let cancelled = false;
    const client = getSupabase();
    if (!client) {
      // Schedule state update outside the synchronous effect body
      Promise.resolve().then(() => { if (!cancelled) setLoading(false); });
      return () => { cancelled = true; };
    }

    client
      .from("app_config")
      .select("rxl_start_choice, rxl_end_choice, rxl_home_addr, rxl_work_addr, fill_near_count, fill_near_radius, rep_features")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("[useAppConfig] fetch:", error.message);
        } else if (data) {
          const cfg = rowToConfig(data as AppConfigRow);
          setConfig(cfg);
          setRepFeatures(cfg.repFeatures);
        }
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, []);

  // Flush pending writes to Supabase
  const flush = useCallback((cfg: AppConfig) => {
    const client = getSupabase();
    if (!client) return;
    // rep_features comes from the shared store so a stale instance can't clobber it.
    const row = { ...configToRow(cfg), rep_features: [...getRepFeatures()], updated_at: new Date().toISOString() };
    client
      .from("app_config")
      .upsert([row])
      .then(({ error }) => {
        if (error) console.error("[useAppConfig] upsert:", error.message);
      });
  }, []);

  // Debounced update — caller fires this on every change
  const update = useCallback((patch: Partial<AppConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      if (patch.repFeatures) setRepFeatures(patch.repFeatures);
      pendingRef.current = next;

      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (pendingRef.current) flush(pendingRef.current);
        pendingRef.current = null;
        timerRef.current = null;
      }, DEBOUNCE_MS);

      return next;
    });
  }, [flush]);

  // Flush on unmount so nothing is lost if component is torn down mid-debounce
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        if (pendingRef.current) flush(pendingRef.current);
      }
    };
  }, [flush]);

  return { config, loading, update };
}
