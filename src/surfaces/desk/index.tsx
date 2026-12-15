// Desk surface registry — plain browser app (no Capacitor, no offline queue
// executor of its own; see below on why SyncManager stays mounted).
// Tabs: Leads, Database, Inbox (standalone
// PlaudInbox, backlog variant, inline-embedded), Analytics (full MileagePanel
// incl. history/export), Settings (full SettingsTab). defaultTab "database",
// chrome "sidebar".
//
// Desk planning views: Canvass, Today and Route are registered here
// too so a rep can plan future days from a desktop. They are the SAME
// components field mounts (no fork); the only desk-specific wiring is
//   - DeskProviders (./providers.tsx) = SelectedDateProvider wrapped around
//     DefaultProviders, so Canvass / Route / Map / planners share one
//     selected date. Field never mounts it and keeps today-only behaviour.
//   - RouteTab surface="desk": shows the date selector and defaults the
//     route start to Home/Work (never GPS) from app config.
//
// Where hydration lives: the initial Supabase pull happens inside ProspectProvider
// (src/store/ProspectStore.tsx, the "Load from Supabase on mount" effect), not in
// useOfflineSync (which only flushes the offline write queue) or useSupabaseSync
// (realtime status badge only). It runs outside the Providers cluster below.
//
// --- Providers decision ---
// Desk keeps the full DefaultProviders stack.
//   - TrackingProvider: useTracking() throws when called outside the
//     provider, and desk Analytics' MileagePanel -> MileageHistory consumes
//     it (allTracks/clearTracks). useLocationTracking gates every native
//     code path on isNative, so mounting the provider is benign on web — it
//     is exactly what the current web PWA already runs. Dropping it would
//     crash Analytics; a desk-only mileage data path is out of scope here.
//   - SyncManager (useOfflineSync): supabase.ts write helpers write direct
//     and enqueue to the offline queue only on failure, so it's a cheap
//     resilience path, not a queue desk needs to "not have" — removing it
//     would change write-failure semantics, not just trim unused plumbing.
//   - Store hydration (see above) is unconditional and surface-agnostic
//     already, so desk needs no separate useDeskSync.
// Net: desk Providers = DefaultProviders, same as field. Do not widen this
// back out without a fresh decision recorded here.

import {
  Users,
  Database,
  Inbox,
  BarChart3,
  Settings,
  Footprints,
  CalendarCheck,
  Navigation,
} from "lucide-react";
import type { SurfaceConfig } from "../types";
import { DeskProviders } from "./providers";
import CanvassTab from "../../crm/CanvassTab";
import TodayTab from "../../crm/TodayTab";
import RouteTab from "../../crm/RouteTab";
import LeadsTabDesk from "../../crm/LeadsTabDesk";
import DatabaseTab from "../../crm/DatabaseTab";
import PlaudInbox from "../../crm/PlaudInbox";
import AnalyticsTab from "../../crm/AnalyticsTab";
import SettingsTab from "../../crm/SettingsTab";

export const surfaceConfig: SurfaceConfig = {
  name: "desk",
  defaultTab: "database",
  chrome: "sidebar",
  // Desk keeps the full corpus — Database tab browses/plans over all of it.
  hydrationScope: "full",
  Providers: DeskProviders,
  tabs: [
    { key: "leads", label: "My Leads", icon: Users, render: () => <LeadsTabDesk /> },
    {
      key: "canvass",
      label: "Canvass",
      icon: Footprints,
      render: ({ navigateTo }) => <CanvassTab onNavigate={navigateTo} />,
    },
    // No MileageControls header on desk — mileage start/stop is a phone action.
    { key: "today", label: "Today", icon: CalendarCheck, render: () => <TodayTab /> },
    { key: "route", label: "Route", icon: Navigation, render: () => <RouteTab surface="desk" /> },
    { key: "database", label: "Database", icon: Database, render: () => <DatabaseTab /> },
    {
      key: "inbox",
      label: "Plaud Inbox",
      icon: Inbox,
      // backlog: all pending regardless of age (desk is the admin review
      // surface, not tied to same-day field visits). inline: embed in the
      // tab body instead of the fixed-overlay modal field uses from Canvass.
      render: () => <PlaudInbox variant="backlog" inline />,
    },
    { key: "analytics", label: "Analytics", icon: BarChart3, render: () => <AnalyticsTab /> },
    { key: "settings", label: "Settings", icon: Settings, render: () => <SettingsTab /> },
  ],
};

export default surfaceConfig;
