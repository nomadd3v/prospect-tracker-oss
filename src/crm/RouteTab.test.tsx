/**
 * RouteTab is date-aware: with a SelectedDateProvider it only lists stops
 * dated the selected day; without one (field) it lists today's stops. The
 * desk surface also shows the date selector and never defaults to GPS start.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import RouteTab from "./RouteTab";
import { SelectedDateProvider } from "../store/SelectedDateContext";
import { deskStartChoice } from "../lib/routeUrls";
import { localTodayStr, addDays } from "../lib/date";
import type { CanvassStop } from "../types/prospect";

const TODAY = localTodayStr();
const TOMORROW = addDays(TODAY, 1);

function stop(id: string, name: string, date: string): CanvassStop {
  return {
    id, name, date,
    address: `${id} Main St`, city: "Springfield", state: "IL", zip: "12345",
    phone: "", email: "", website: "", status: "not_visited", priority: 0,
    notes: "", followUpDate: "", fromDbId: "", lat: 0, lng: 0,
  } as unknown as CanvassStop;
}

const STOPS = [
  stop("a", "Alpha Diner", TODAY),
  stop("b", "Bravo Grill", TOMORROW),
  stop("c", "Charlie Cafe", TOMORROW),
];

vi.mock("../store/ProspectStore", () => ({
  useProspects: () => ({ canvassStops: STOPS, dbRecords: [], dispatch: () => {} }),
}));
vi.mock("../components/ui/Toast", () => ({ useToast: () => ({ toast: () => {} }) }));
vi.mock("../hooks/useFeature", () => ({ useFeatures: () => () => true }));
vi.mock("../hooks/useAppConfig", () => ({
  useAppConfig: () => ({
    loading: false,
    update: () => {},
    config: {
      rxlStartChoice: "gps", rxlEndChoice: "none",
      rxlHomeAddr: "1 Home Rd", rxlWorkAddr: "",
      fillNearCount: 8, fillNearRadius: 3,
    },
  }),
}));
vi.mock("../lib/supabase", () => ({ getSupabase: () => null, isSupabaseEnabled: () => false }));

describe("RouteTab date filter", () => {
  it("lists only stops dated the selected day (desk, provider present)", () => {
    const html = renderToString(
      <SelectedDateProvider initialDate={TOMORROW}>
        <RouteTab surface="desk" />
      </SelectedDateProvider>,
    );
    expect(html).toContain("Bravo Grill");
    expect(html).toContain("Charlie Cafe");
    expect(html).not.toContain("Alpha Diner");
    expect(html).toContain('data-testid="date-selector"');
  });

  it("without a provider (field) lists today's stops only and shows no date selector", () => {
    const html = renderToString(<RouteTab />);
    expect(html).toContain("Alpha Diner");
    expect(html).not.toContain("Bravo Grill");
    expect(html).not.toContain('data-testid="date-selector"');
  });

  it("shows the date-aware empty state on desk when nothing is planned", () => {
    const far = addDays(TODAY, 30);
    const html = renderToString(
      <SelectedDateProvider initialDate={far}>
        <RouteTab surface="desk" />
      </SelectedDateProvider>,
    );
    expect(html).toContain("No stops planned for");
    expect(html).toContain(far);
    expect(html).toContain("Plan from Database");
  });
});

describe("deskStartChoice", () => {
  const base = { rxlHomeAddr: "", rxlWorkAddr: "" };
  it("keeps a non-GPS saved choice", () => {
    expect(deskStartChoice({ ...base, rxlStartChoice: "work" })).toBe("work");
  });
  it("replaces GPS with Home, then Work, then none", () => {
    expect(deskStartChoice({ rxlStartChoice: "gps", rxlHomeAddr: "h", rxlWorkAddr: "w" })).toBe("home");
    expect(deskStartChoice({ rxlStartChoice: "gps", rxlHomeAddr: "", rxlWorkAddr: "w" })).toBe("work");
    expect(deskStartChoice({ rxlStartChoice: "gps", rxlHomeAddr: "", rxlWorkAddr: "" })).toBe("none");
  });
});
