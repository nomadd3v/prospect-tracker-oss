/**
 * Interface mode. "simple" = what a rep sees; "advanced" = the full app.
 *
 * - Owner: "advanced" by default; the Interface Mode switch becomes
 *   "Preview rep view" (preview on = exactly what a rep sees).
 * - Everyone else, and unknown role: always "simple" (the rep-feature flags
 *   in app_config.rep_features can still switch individual extras on, see
 *   useFeature).
 *
 * The preview flag is a shared store so every component updates together.
 */

import { useSyncExternalStore } from "react";
import { useRole } from "./useRole";

export type UiMode = "advanced" | "simple";

const PREVIEW_KEY = "bb-rep-preview";
const listeners = new Set<() => void>();

function readPreview(): boolean {
  try {
    return localStorage.getItem(PREVIEW_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setRepPreview(on: boolean): void {
  try {
    if (on) localStorage.setItem(PREVIEW_KEY, "1");
    else localStorage.removeItem(PREVIEW_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useRepPreview(): boolean {
  return useSyncExternalStore(subscribe, readPreview, () => false);
}

export function useUiMode() {
  const { isOwner } = useRole();
  const preview = useRepPreview();
  const mode: UiMode = isOwner && !preview ? "advanced" : "simple";

  function toggleUiMode() {
    if (isOwner) setRepPreview(!preview);
  }

  return { mode, toggleUiMode, isOwner, preview };
}
