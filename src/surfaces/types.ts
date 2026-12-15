// Surface registry types: the fixed contract both `src/surfaces/field` and `src/surfaces/desk`
// implement. A surface is a build-time choice of tabs, chrome and data scope.

import type { ComponentType, ReactNode } from "react";

export interface SurfaceTab {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  render: (ctx: { navigateTo: (key: string) => void }) => ReactNode;
}

export interface SurfaceConfig {
  name: "field" | "desk";
  tabs: SurfaceTab[];
  defaultTab: string;
  /** Wraps AppShell. field and desk both use the full DefaultProviders stack
   * (desk Analytics' MileageHistory needs
   * TrackingProvider, and the offline queue is cheap write-failure
   * resilience desk keeps too). */
  Providers: ComponentType<{ children: ReactNode }>;
  /** Shell chrome: "tabs" (current top tab bar) or "sidebar" (desk layout). */
  chrome: "tabs" | "sidebar";
  /**
   * How ProspectStore hydrates db_records on mount:
   *  - "full": every row (desk — Database tab needs the corpus).
   *  - "working": only the field working set (`db.dbRecords.fetchWorkingSet`)
   *    — records in play (status in_canvass/lead/converted), referenced by a
   *    canvass stop in the [today-7, today+14] window, day-assigned, or
   *    pulled onto the phone via `metadata.fieldPull`.
   */
  hydrationScope: "full" | "working";
}
