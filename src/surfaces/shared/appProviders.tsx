// Shared provider cluster used by each surface's Providers. field and desk both
// point at DefaultProviders: desk keeps the full stack rather than diverging, since
// TrackingProvider is required by desk
// Analytics' MileageHistory, and the offline queue is cheap write-failure
// resilience worth keeping everywhere.

import { type ReactNode } from "react";
import { TrackingProvider } from "../../store/TrackingContext";
import { useOfflineSync } from "../../hooks/useOfflineSync";


export function SyncManager() {
  useOfflineSync();
  return null;
}



/**
 * Full provider cluster (used by both field and desk). Mounted inside ToastProvider
 * (SyncManager uses useToast) and outside/around AppShell
 * so the native tracking session survives tab navigation.
 */
export function DefaultProviders({ children }: { children: ReactNode }) {
  return (
    <>
      <SyncManager />
      <TrackingProvider>{children}</TrackingProvider>
    </>
  );
}
