// Context that shares one location-tracking session across the app.
import { createContext, useContext, type ReactNode } from "react";
import { useLocationTracking } from "../hooks/useLocationTracking";

export type TrackingValue = ReturnType<typeof useLocationTracking>;

const TrackingContext = createContext<TrackingValue | null>(null);

/**
 * Mounts useLocationTracking ONCE at the app root so the native tracking session
 * survives tab navigation.
 *
 * BUG IT FIXES: the hook previously lived inside `MileagePanel`, which only renders
 * on the Analytics → "field" sub-tab. Navigating anywhere else (Canvass, Route,
 * Map, another Analytics sub-tab) UNMOUNTED MileagePanel, and the hook's cleanup
 * effect fired `BackgroundGeolocation.stop()` — silently killing the native tracking
 * service mid-fieldwork (the toggle then correctly read "off"). Hoisting the hook to
 * a provider that never unmounts on tab nav keeps tracking alive across the app.
 */
export function TrackingProvider({ children }: { children: ReactNode }) {
  const value = useLocationTracking();
  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTracking(): TrackingValue {
  const ctx = useContext(TrackingContext);
  if (ctx === null) {
    throw new Error("useTracking must be used within <TrackingProvider>");
  }
  return ctx;
}
