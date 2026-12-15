// Field surface registry — Android APK (and field PWA).
// Trimmed to the field diet: Canvass (default), Today, Route, Leads,
// Settings (FieldSettingsTab). Database + Analytics are desk-only. Leads mounts
// LeadsTabField, the slim search/quick-update composition (no Kanban board,
// no mailing-list sync) — see src/crm/LeadsTabField.tsx.

import {
  Users,
  Footprints,
  CalendarCheck,
  Navigation,
  Settings,
} from "lucide-react";
import type { SurfaceConfig } from "../types";
import { DefaultProviders } from "../shared/appProviders";
import LeadsTabField from "../../crm/LeadsTabField";
import CanvassTab from "../../crm/CanvassTab";
import TodayTab from "../../crm/TodayTab";
import RouteTab from "../../crm/RouteTab";
import FieldSettingsTab from "../../crm/FieldSettingsTab";
import MileageControls from "../../crm/mileage/MileageControls";

export const surfaceConfig: SurfaceConfig = {
  name: "field",
  defaultTab: "canvass",
  chrome: "tabs",
  // The phone hydrates the field working set only, never the whole
  // db_records corpus.
  hydrationScope: "working",
  Providers: DefaultProviders,
  tabs: [
    {
      key: "canvass",
      label: "Canvass",
      icon: Footprints,
      render: ({ navigateTo }) => <CanvassTab onNavigate={navigateTo} />,
    },
    {
      key: "today",
      label: "Today",
      icon: CalendarCheck,
      // Mileage start/stop mounts above the follow-up queue — Today is the
      // "what's next right now" view . TodayTab is shared with desk, so this is composed here via
      // its optional `header` prop rather than hardcoded into TodayTab.
      render: () => <TodayTab header={<MileageControls />} />,
    },
    { key: "route", label: "Route", icon: Navigation, render: () => <RouteTab /> },
    { key: "leads", label: "My Leads", icon: Users, render: () => <LeadsTabField /> },
    { key: "settings", label: "Settings", icon: Settings, render: () => <FieldSettingsTab /> },
  ],
};

export default surfaceConfig;
