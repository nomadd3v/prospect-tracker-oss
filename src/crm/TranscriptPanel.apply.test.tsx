// Regression: new stops resolved from the Plaud Inbox used to land bare.
// The shared TranscriptPanel apply path (voice memo, Plaud Inbox, paste) must
// fill the place, set a visit status + history, log the note, carry Square.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const dispatch = vi.fn();
let stops: unknown[] = [];
vi.mock("../store/ProspectStore", () => ({ useProspects: () => ({ canvassStops: stops, dispatch }) }));
vi.mock("../components/ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("../hooks/useBackHandler", () => ({ useBackHandler: () => undefined }));
vi.mock("../lib/supabase", () => ({ db: { locationTracks: { fetchByDate: async () => [] } } }));
const lookupPlace = vi.fn();
vi.mock("../lib/placeLookup", async (orig) => ({
  ...(await orig<typeof import("../lib/placeLookup")>()),
  lookupPlace: (...a: unknown[]) => lookupPlace(...a),
  lookupNearby: async () => [],
}));

import TranscriptPanel from "./TranscriptPanel";
import type { TranscriptExtraction } from "../types/prospect";

const ex: TranscriptExtraction = {
  business: { name: "Riverside Grill", city: "Riverton" },
  fields: { contact: "Sam", phone: "", email: "", priority: "hot", followUpDate: "2026-10-21" },
  summary: "Owner Sam, on Square, wants a demo.",
};

beforeEach(() => { dispatch.mockReset(); lookupPlace.mockReset(); stops = []; });

describe("TranscriptPanel — new-business apply", () => {
  it("fills place, sets come_back + history, logs the note, flags Square, keeps follow-up", async () => {
    lookupPlace.mockResolvedValue([{ source: "google", name: "Riverside Grill", street: "100 Sample St", city: "Riverton", state: "IL", zip: "12346", phone: "(555) 555-0142", website: "https://riverside.example", lat: 33.581, lng: -79.0216 }]);
    const onApplied = vi.fn();
    render(<TranscriptPanel initialExtraction={ex} onClose={vi.fn()} onApplied={onApplied} />);
    fireEvent.click(screen.getByRole("button", { name: /Add as new stop/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());

    expect(lookupPlace).toHaveBeenCalledWith("Riverside Grill Riverton", { limit: 5 });
    const types = dispatch.mock.calls.map((c) => c[0].type);
    expect(types).toEqual(["ADD_STOP", "UPDATE_STOP_STATUS", "ADD_STOP_NOTE"]);
    const [add, status, note] = dispatch.mock.calls.map((c) => c[0]);
    expect(add.stop).toMatchObject({
      address: "100 Sample St", zip: "12346", phone: "(555) 555-0142", website: "https://riverside.example",
      lat: 33.581, lng: -79.0216, followUpDate: "2026-10-21",
    });
    expect(status).toMatchObject({ id: add.id, status: "come_back" });
    expect(note.stopId).toBe(add.id);
    expect(note.text).toContain("Interest: hot");
    expect(onApplied).toHaveBeenCalledWith({ stopId: add.id });
  });

  it("honours the rep's outcome pick and never borrows a different business's address", async () => {
    lookupPlace.mockResolvedValue([{ source: "google", name: "Inlet Coffee Co", street: "9 Elsewhere", city: "", state: "", zip: "", phone: "", website: "" }]);
    render(<TranscriptPanel initialExtraction={ex} onClose={vi.fn()} />);
    fireEvent.change(screen.getByTestId("visit-outcome"), { target: { value: "dropped_folder" } });
    fireEvent.click(screen.getByRole("button", { name: /Add as new stop/ }));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(3));
    const [add, status] = dispatch.mock.calls.map((c) => c[0]);
    expect(add.stop.address).toBe("");
    expect(status.status).toBe("dropped_folder");
  });

  it("matched existing stop: logs the visit, sets come_back from not_visited", async () => {
    stops = [{ id: "s1", name: "Riverside Grill", city: "Riverton", status: "not_visited", notesLog: [], phone: "", email: "", followUpDate: "", date: "2026-10-15" }];
    render(<TranscriptPanel initialExtraction={ex} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Save to stop/ }));
    const [upd, status] = dispatch.mock.calls.map((c) => c[0]);
    expect(upd.type).toBe("UPDATE_STOP");
    expect(upd.updates.notesLog).toHaveLength(1);
    expect(upd.updates.followUpDate).toBe("2026-10-21");
    expect(status).toMatchObject({ type: "UPDATE_STOP_STATUS", id: "s1", status: "come_back" });
  });

  it("a new stop that would GPS-dedup onto a same-day stop goes to that stop instead (no ghost id)", async () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    stops = [{ id: "next-door", name: "Harbor Taproom", city: "Riverton", status: "not_visited", notesLog: [], phone: "", email: "", followUpDate: "", date: iso, lat: 33.58101, lng: -79.0216 }];
    lookupPlace.mockResolvedValue([{ source: "google", name: "Riverside Grill", street: "100 Sample St", city: "Riverton", state: "IL", zip: "", phone: "", website: "", lat: 33.581, lng: -79.0216 }]);
    const onApplied = vi.fn();
    render(<TranscriptPanel initialExtraction={ex} onClose={vi.fn()} onApplied={onApplied} />);
    fireEvent.click(screen.getByRole("button", { name: /Add as new stop/ }));
    await screen.findByRole("button", { name: /Save to stop/ });
    expect(dispatch).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
  });
});

describe("TranscriptPanel — voice-review sheet (accept / unsure / unverified)", () => {
  it("rejecting a flagged field keeps it off the stop and logs it as Unverified", async () => {
    stops = [{ id: "s1", name: "Riverside Grill", city: "Riverton", status: "not_visited", notesLog: [], phone: "", email: "", followUpDate: "", date: "2026-10-15" }];
    const flagged: TranscriptExtraction = {
      business: { name: "Riverside Grill", city: "Riverton" },
      fields: { contact: "", phone: "", email: "", decisionMaker: "Sam (owner)", priority: "", followUpDate: "" },
      summary: "",
      unsure: ["decisionMaker"],
    };
    render(<TranscriptPanel initialExtraction={flagged} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("accept-decisionMaker"));
    fireEvent.click(screen.getByRole("button", { name: /Save to stop/ }));
    const [upd] = dispatch.mock.calls.map((c) => c[0]);
    expect(upd.updates.decisionMaker).toBeUndefined();
    expect(upd.updates.notesLog).toHaveLength(2);
    expect(upd.updates.notesLog[1].text).toContain("Unverified from voice memo: Decision Maker: Sam (owner)");
  });

  it("an accepted decisionMaker persists onto the stop", async () => {
    stops = [{ id: "s1", name: "Riverside Grill", city: "Riverton", status: "not_visited", notesLog: [], phone: "", email: "", followUpDate: "", date: "2026-10-15" }];
    const withDm: TranscriptExtraction = {
      business: { name: "Riverside Grill", city: "Riverton" },
      fields: { contact: "", phone: "", email: "", decisionMaker: "Sam (owner)", priority: "", followUpDate: "" },
      summary: "",
    };
    render(<TranscriptPanel initialExtraction={withDm} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Save to stop/ }));
    const [upd] = dispatch.mock.calls.map((c) => c[0]);
    expect(upd.updates.decisionMaker).toBe("Sam (owner)");
  });

  it("preselects the extractor-proposed status on the visit-outcome dropdown", async () => {
    stops = [{ id: "s1", name: "Riverside Grill", city: "Riverton", status: "not_visited", notesLog: [], phone: "", email: "", followUpDate: "", date: "2026-10-15" }];
    const withStatus: TranscriptExtraction = {
      business: { name: "Riverside Grill", city: "Riverton" },
      fields: { contact: "", phone: "", email: "", decisionMaker: "", priority: "", followUpDate: "" },
      summary: "",
      proposedStatus: "not_interested",
    };
    render(<TranscriptPanel initialExtraction={withStatus} onClose={vi.fn()} />);
    expect((await screen.findByTestId("visit-outcome") as HTMLSelectElement).value).toBe("not_interested");
    fireEvent.click(screen.getByRole("button", { name: /Save to stop/ }));
    const [, status] = dispatch.mock.calls.map((c) => c[0]);
    expect(status).toMatchObject({ type: "UPDATE_STOP_STATUS", id: "s1", status: "not_interested" });
  });
});

describe("TranscriptPanel — review-pane place search", () => {
  it("a name-only memo picks the Google place and the new stop is filled from it", async () => {
    lookupPlace.mockResolvedValue([{ source: "google", name: "Sample Market & Buffet", street: "500 Main St", city: "Springfield", state: "IL", zip: "12345", phone: "(555) 555-0101", website: "", placeId: "gpid", lat: 33.7, lng: -78.88 }]);
    const memo: TranscriptExtraction = { ...ex, business: { name: "Sample Market", city: "" } };
    const onApplied = vi.fn();
    render(<TranscriptPanel initialExtraction={memo} onClose={vi.fn()} onApplied={onApplied} />);
    fireEvent.click(await screen.findByText("Sample Market & Buffet", {}, { timeout: 2000 }));
    expect(screen.getByTestId("picked-place").textContent).toContain("500 Main St");
    fireEvent.click(screen.getByRole("button", { name: /Add as new stop/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    const add = dispatch.mock.calls[0][0];
    expect(add.stop).toMatchObject({ name: "Sample Market & Buffet", address: "500 Main St", city: "Springfield", lat: 33.7, lng: -78.88, placeId: "gpid" });
    expect(lookupPlace).toHaveBeenCalledTimes(1);
  });

  it("a bare existing stop gets linked + filled on Save to stop", async () => {
    lookupPlace.mockResolvedValue([{ source: "google", name: "Sample Market & Buffet", street: "500 Main St", city: "Springfield", state: "IL", zip: "12345", phone: "", website: "", placeId: "gpid", lat: 33.7, lng: -78.88 }]);
    stops = [{ id: "s1", name: "Sample Market and Buffet", city: "", address: "", state: "", zip: "", phone: "", email: "", website: "", status: "come_back", date: "2026-10-22", notesLog: [], history: [], followUpDate: "", fromDbId: "" }];
    render(<TranscriptPanel initialExtraction={{ ...ex, business: { name: "Sample Market and Buffet", city: "" } }} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText("Sample Market & Buffet", {}, { timeout: 2000 }));
    fireEvent.click(screen.getByRole("button", { name: /Save to stop/ }));
    const upd = dispatch.mock.calls.find((c) => c[0].type === "UPDATE_STOP")![0];
    expect(upd.updates).toMatchObject({ address: "500 Main St", city: "Springfield", lat: 33.7, lng: -78.88 });
  });
});
