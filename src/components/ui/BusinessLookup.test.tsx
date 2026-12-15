// Tests for the business lookup picker.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BusinessLookup from "./BusinessLookup";
import { lookupPlace, type PlaceCandidate } from "../../lib/placeLookup";

vi.mock("../../lib/placeLookup", () => ({ lookupPlace: vi.fn(), availableProviders: () => ["nominatim"] }));

const cand: PlaceCandidate = {
  source: "google",
  name: "Joe's Pizza",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "12345",
  phone: "(555) 555-0100",
  website: "https://joespizza.example",
  type: "Restaurant",
  placeId: "p1",
};

// No beforeEach mockClear/mockReset here on purpose: each test sets its own
// implementation and asserts with toHaveBeenCalledWith, and under vitest 4 a
// cleared/reset spy whose implementation throws gets that error re-raised
// through RTL's waitFor even though the component catches it.

describe("BusinessLookup", () => {
  it("is disabled until the name has at least 3 characters", () => {
    const { rerender } = render(<BusinessLookup name="Jo" onPick={() => undefined} />);
    expect(screen.getByRole("button", { name: /look up business/i })).toBeDisabled();
    rerender(<BusinessLookup name="Joe" onPick={() => undefined} />);
    expect(screen.getByRole("button", { name: /look up business/i })).toBeEnabled();
  });

  it("queries with the default area when no city is given, lists candidates, and calls onPick", async () => {
    vi.mocked(lookupPlace).mockResolvedValue([cand]);
    const onPick = vi.fn();
    render(<BusinessLookup name="Joe's Pizza" onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /look up business/i }));

    await waitFor(() => expect(screen.getByRole("option")).toBeInTheDocument());
    expect(lookupPlace).toHaveBeenCalledWith("Joe's Pizza Springfield IL", expect.objectContaining({ signal: expect.anything() }));
    expect(screen.getByText(/123 Main St, Springfield · \(555\) 555-0100/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option").querySelector("button")!);
    expect(onPick).toHaveBeenCalledWith(cand);
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("uses the typed city in the query and shows 'No match' on an empty result", async () => {
    vi.mocked(lookupPlace).mockResolvedValue([]);
    render(<BusinessLookup name="Nowhere Diner" city="Fairview" onPick={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /look up business/i }));
    await waitFor(() => expect(screen.getByText(/No match/)).toBeInTheDocument());
    expect(lookupPlace).toHaveBeenCalledWith("Nowhere Diner Fairview", expect.anything());
  });

  it("surfaces a lookup error inline", async () => {
    // `await lookupPlace()` sits inside the component's try/catch, so a
    // synchronous throw exercises the same error path as a rejection.
    vi.mocked(lookupPlace).mockImplementation(() => {
      throw new Error("Outscraper rejected the API key — check it in Settings.");
    });
    render(<BusinessLookup name="Joe's Pizza" onPick={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /look up business/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/rejected the API key/));
  });
});
