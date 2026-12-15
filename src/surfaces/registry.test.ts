// Invariant tests for the field and desk surface registries.
import type * as React from "react";
import { describe, it, expect } from "vitest";
import fieldSurface from "./field/index";
import deskSurface from "./desk/index";
import { DeskProviders } from "./desk/providers";
import { DefaultProviders } from "./shared/appProviders";
import { SelectedDateProvider } from "../store/SelectedDateContext";
import CanvassTab from "../crm/CanvassTab";
import TodayTab from "../crm/TodayTab";
import RouteTab from "../crm/RouteTab";
import LeadsTabField from "../crm/LeadsTabField";
import LeadsTabDesk from "../crm/LeadsTabDesk";
import SettingsTab from "../crm/SettingsTab";
import FieldSettingsTab from "../crm/FieldSettingsTab";
import DatabaseTab from "../crm/DatabaseTab";
import AnalyticsTab from "../crm/AnalyticsTab";
import PlaudInbox from "../crm/PlaudInbox";
import MileageControls from "../crm/mileage/MileageControls";

const SURFACES = [
  { name: "field", config: fieldSurface },
  { name: "desk", config: deskSurface },
] as const;

describe("surface registry invariants", () => {
  for (const { name, config } of SURFACES) {
    describe(name, () => {
      it("is importable and exposes a SurfaceConfig", () => {
        expect(config).toBeTruthy();
        expect(config.name).toBe(name);
        expect(Array.isArray(config.tabs)).toBe(true);
        expect(config.tabs.length).toBeGreaterThan(0);
      });

      it("has unique tab keys", () => {
        const keys = config.tabs.map((t) => t.key);
        expect(new Set(keys).size).toBe(keys.length);
      });

      it("defaultTab is present in the tab list", () => {
        const keys = config.tabs.map((t) => t.key);
        expect(keys).toContain(config.defaultTab);
      });

      it("every tab has a label, an icon component, and a render function", () => {
        for (const tab of config.tabs) {
          expect(typeof tab.key).toBe("string");
          expect(tab.key.length).toBeGreaterThan(0);
          expect(typeof tab.label).toBe("string");
          expect(tab.label.length).toBeGreaterThan(0);
          expect(tab.icon).toBeTruthy();
          expect(typeof tab.render).toBe("function");
        }
      });

      it("Providers is a component", () => {
        expect(typeof config.Providers).toBe("function");
      });

      it("chrome is a known value", () => {
        expect(["tabs", "sidebar"]).toContain(config.chrome);
      });

      it("hydrationScope is a known value", () => {
        expect(["full", "working"]).toContain(config.hydrationScope);
      });
    });
  }

  it("field is the trimmed diet — canvass/today/route/leads/settings, canvass default", () => {
    // field drops Database + Analytics
    // and defaults to Canvass instead of Leads.
    const fieldKeys = fieldSurface.tabs.map((t) => t.key);
    expect(fieldKeys).toEqual(["canvass", "today", "route", "leads", "settings"]);
    expect(fieldSurface.defaultTab).toBe("canvass");
    expect(fieldSurface.chrome).toBe("tabs");
    expect(fieldKeys).not.toContain("database");
    expect(fieldKeys).not.toContain("analytics");
    // the phone hydrates the working subset of db_records only.
    expect(fieldSurface.hydrationScope).toBe("working");
  });

  it("desk is the admin/review + planning surface — leads/canvass/today/route/database/inbox/analytics/settings, database default, sidebar chrome", () => {
    // desk has Leads/Database/Inbox/Analytics/Settings plus Canvass/Today/
    // Route (same components as field, date-aware via SelectedDateProvider).
    const deskKeys = deskSurface.tabs.map((t) => t.key);
    expect(deskKeys).toEqual(["leads", "canvass", "today", "route", "database", "inbox", "analytics", "settings"]);
    expect(deskSurface.defaultTab).toBe("database");
    expect(deskSurface.chrome).toBe("sidebar");
    // desk keeps the full corpus (Database tab needs it).
    expect(deskSurface.hydrationScope).toBe("full");
  });

  it("desk Providers wrap the shared DefaultProviders stack with SelectedDateProvider; field keeps DefaultProviders alone (today-only)", () => {
    expect(fieldSurface.Providers).toBe(DefaultProviders);
    expect(deskSurface.Providers).toBe(DeskProviders);
    // Render the desk provider tree one level and pin the wrapper order:
    // SelectedDateProvider outermost, DefaultProviders inside it.
    const tree = DeskProviders({ children: null }) as React.ReactElement<{ children: React.ReactElement }>;
    expect(tree.type).toBe(SelectedDateProvider);
    expect(tree.props.children.type).toBe(DefaultProviders);
  });

  it("each tab key renders its expected component (pinned by import, not cross-surface identity)", () => {
    // Comparing field vs desk to each other would stay
    // green if BOTH switched to the same wrong component — pin against the
    // actual imports instead, and pin field Today's MileageControls header.
    const noopNav = { navigateTo: () => {} };
    const renderOf = (config: typeof fieldSurface, key: string) => {
      const tab = config.tabs.find((t) => t.key === key);
      expect(tab, `${config.name}:${key}`).toBeTruthy();
      return tab!.render(noopNav) as React.ReactElement;
    };
    const EXPECTED: Array<[string, React.ComponentType | undefined, React.ComponentType | undefined]> = [
      ["canvass", CanvassTab, CanvassTab],
      ["today", TodayTab, TodayTab],
      ["route", RouteTab, RouteTab],
      ["leads", LeadsTabField, LeadsTabDesk],
      ["settings", FieldSettingsTab, SettingsTab],
      ["database", undefined, DatabaseTab],
      ["analytics", undefined, AnalyticsTab],
      ["inbox", undefined, PlaudInbox],
    ];
    for (const [key, fieldComp, deskComp] of EXPECTED) {
      if (fieldComp) expect(renderOf(fieldSurface, key).type).toBe(fieldComp);
      else expect(fieldSurface.tabs.some((t) => t.key === key)).toBe(false);
      if (deskComp) expect(renderOf(deskSurface, key).type).toBe(deskComp);
      else expect(deskSurface.tabs.some((t) => t.key === key)).toBe(false);
    }
    // Field Today mounts MileageControls via the header prop; desk does not
    // (mileage start/stop is a phone action).
    const fieldTodayEl = renderOf(fieldSurface, "today") as React.ReactElement<{ header?: React.ReactElement }>;
    expect(fieldTodayEl.props.header?.type).toBe(MileageControls);
    const deskTodayEl = renderOf(deskSurface, "today") as React.ReactElement<{ header?: React.ReactElement }>;
    expect(deskTodayEl.props.header).toBeUndefined();

    // Route: desk passes surface="desk" (date selector + non-GPS start
    // default); field passes nothing, so its behaviour is untouched.
    const deskRouteEl = renderOf(deskSurface, "route") as React.ReactElement<{ surface?: string }>;
    expect(deskRouteEl.props.surface).toBe("desk");
    const fieldRouteEl = renderOf(fieldSurface, "route") as React.ReactElement<{ surface?: string }>;
    expect(fieldRouteEl.props.surface).toBeUndefined();

    // Desk Inbox mounts the backlog variant, inline-embedded — pin the props,
    // not just the component, so `variant`/`inline` can't silently regress.
    const deskInboxEl = renderOf(deskSurface, "inbox") as React.ReactElement<{
      variant?: string;
      inline?: boolean;
    }>;
    expect(deskInboxEl.props.variant).toBe("backlog");
    expect(deskInboxEl.props.inline).toBe(true);
  });
});
