/**
 * Shared app_config.rep_features list. One module-level store so every
 * useFeature() call sees the same value (useAppConfig keeps per-component
 * state). Cached in localStorage so a rep who opens the app offline keeps
 * the features the owner enabled.
 */

import { useSyncExternalStore } from "react";
import { getSupabase } from "../lib/supabase";

const CACHE_KEY = "bb-rep-features";
const EMPTY: readonly string[] = Object.freeze([]);

function readCache(): readonly string[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : EMPTY;
  } catch {
    return EMPTY;
  }
}

let current: readonly string[] = readCache();
let loadStarted = false;
const listeners = new Set<() => void>();

export function getRepFeatures(): readonly string[] {
  return current;
}

export function setRepFeatures(keys: readonly string[]): void {
  const next = [...new Set(keys)];
  if (next.length === current.length && next.every((k, i) => k === current[i])) return;
  current = next;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    /* quota — offline start just won't be cached */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Fetch once per page load (no-op offline / unconfigured; cache stands). */
export function loadRepFeatures(): void {
  if (loadStarted) return;
  const client = getSupabase();
  if (!client) return;
  loadStarted = true;
  void client
    .from("app_config")
    .select("rep_features")
    .eq("id", 1)
    .maybeSingle()
    .then(({ data, error }: { data: { rep_features?: string[] | null } | null; error: unknown }) => {
      if (error) {
        loadStarted = false;
        return;
      }
      if (data) setRepFeatures(data.rep_features ?? []);
    });
}

export function useRepFeatures(): readonly string[] {
  loadRepFeatures();
  return useSyncExternalStore(subscribe, getRepFeatures, getRepFeatures);
}

/** Test helper. */
export function __resetRepFeaturesStore(): void {
  current = EMPTY;
  loadStarted = false;
  listeners.clear();
}
