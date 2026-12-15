// Application root: providers (store, toasts, surface providers) around the shell.
import * as React from "react";
import { useEffect } from "react";
import { ProspectProvider, useProspects } from "./store/ProspectStore";
import { ToastProvider } from "./components/ui/Toast";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { useTracking } from "./store/TrackingContext";
import AutoArmPrompt from "./crm/mileage/AutoArmPrompt";
import { Target } from "lucide-react";
import ProspectTracker from "./ProspectTracker";
import { useCurrentRep } from "./hooks/useCurrentRep";
import { setUsageRep } from "./lib/usageLog";
import FabButton from "./components/fab/FabButton";
import SignInScreen from "./crm/SignInScreen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { isNative } from "./lib/platform";
import surfaceConfig from "@surface";

function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div className="bg-warn text-warn-on text-center text-xs py-1.5 px-3 font-medium">
      You are offline — changes will sync when connection is restored
    </div>
  );
}

/** Loud banner when tracking is ON but no fix has landed for >20 min. */
function TrackingDeadBanner() {
  const { health } = useTracking();
  if (health.status !== "dead") return null;
  return (
    <div className="bg-danger text-danger-on text-center text-xs py-1.5 px-3 font-medium" data-testid="tracking-dead-banner">
      GPS tracking is ON but silent for {health.lastFixAgeMin} min — check the notification, location “Allow all the time”, and battery “Unrestricted”
    </div>
  );
}

function LoadingScreen() {
  return (
    <div className="h-screen flex flex-col items-center justify-center bg-page gap-4">
      <div className="w-14 h-14 rounded-xl bg-accent-soft flex items-center justify-center animate-pulse">
        <Target className="w-8 h-8 text-accent-fg" />
      </div>
      <p className="text-fg-muted text-sm">Loading your data...</p>
    </div>
  );
}

function AppShell() {
  const { hydrated } = useProspects();
  const repState = useCurrentRep();
  const currentRep = repState.state === "ready" ? repState.currentRep : null;
  // Attribute usage telemetry to the current rep across devices.
  React.useEffect(() => {
    setUsageRep(currentRep?.id ?? null);
  }, [currentRep?.id]);
  useEffect(() => {
    if (!isNative) return;
    // Extend webview behind status bar and nav bar so env(safe-area-inset-*)
    // is populated from the real system insets.
    StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  }, []);

  if (!hydrated) return <LoadingScreen />;
  if (repState.state === "loading") return <LoadingScreen />;
  if (repState.state === "no-session") return <SignInScreen />;
  if (repState.state === "awaiting-onboarding") {
    return <SignInScreen awaitingOnboarding={{ authUser: repState.authUser, email: repState.email }} />;
  }

  return (
    <>
      <div className="h-screen overflow-hidden bg-page flex flex-col">
        <OfflineBanner />
        <TrackingDeadBanner />
        <div className="flex-1 overflow-hidden">
          <ProspectTracker />
        </div>
      </div>
      <AutoArmPrompt />
      <FabButton />
    </>
  );
}

const { Providers } = surfaceConfig;

/** Root component. */
export default function App() {
  return (
    <ProspectProvider hydrationScope={surfaceConfig.hydrationScope}>
      <ToastProvider>
        {/* Surface-provided cluster:
            field mounts SyncManager +
            TrackingProvider here (moved from this file). Mounted inside
            ToastProvider since some of them use useToast, and wraps AppShell
            so the native tracking session survives tab navigation — it used
            to die whenever the Analytics→field MileagePanel unmounted. */}
        <Providers>
          <AppShell />
        </Providers>
      </ToastProvider>
    </ProspectProvider>
  );
}
