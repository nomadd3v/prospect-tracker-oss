// Theme state hook: the available themes, persistence and applying the theme to the document.
import { useSyncExternalStore } from "react";

export const THEMES = ["dark", "light", "circuit"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = "bb-theme";

/** Existing saved values (dark/light) keep working; anything unknown falls back to dark. */
export function parseTheme(raw: string | null | undefined): Theme {
  return (THEMES as readonly string[]).includes(raw ?? "") ? (raw as Theme) : "dark";
}

function readSaved(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "dark";
  }
}

let current: Theme = readSaved();
const listeners = new Set<() => void>();

const THEME_COLOR: Record<Theme, string> = { dark: "#0f1117", light: "#ffffff", circuit: "#062a4a" };

function apply(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

// Apply immediately at module load, before React renders (index.html also does
// this inline in <head> so even the first paint is themed).
apply(current);

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function setTheme(next: Theme) {
  if (next === current) return;
  current = next;
  apply(next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    /* private mode / quota: theme still applies for this session */
  }
  listeners.forEach((l) => l());
}

/** Shared store, so the picker and theme-aware widgets (map tiles) stay in sync. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current, () => "dark" as Theme);
  return { theme, setTheme };
}
