// Tests for the lookup merge panel.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import LookupMergePanel from "./LookupMergePanel";
import type { PlaceCandidate } from "../../lib/placeLookup";

const cand: PlaceCandidate = {
  source: "google",
  name: "Joe's Pizza",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "12345",
  phone: "(555) 555-0100",
  website: "https://joespizza.example",
  type: "Retail",
  placeId: "p1",
  lat: 33.6891,
  lng: -78.8867,
};

describe("LookupMergePanel", () => {
  it("pre-checks fill rows, leaves replace rows unchecked, and applies only checked rows", () => {
    const onApply = vi.fn();
    render(
      <LookupMergePanel
        current={{ name: "Joe's Pizza", address: "", city: "Fairview", phone: "", type: "Retail" }}
        candidate={cand}
        onApply={onApply}
        onCancel={() => undefined}
      />,
    );

    // name and type are equal → hidden
    expect(screen.queryByLabelText(/Name$/)).toBeNull();
    expect(screen.queryByLabelText(/Type$/)).toBeNull();

    expect(screen.getByLabelText("Fill Address")).toBeChecked();
    expect(screen.getByLabelText("Fill Phone")).toBeChecked();
    expect(screen.getByLabelText("Replace City")).not.toBeChecked();

    // fill: address, state, zip, phone, website = 5; city unchecked
    expect(screen.getByRole("button", { name: /Apply 5/ })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Replace City"));
    expect(screen.getByRole("button", { name: /Apply 6/ })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Fill Website"));

    fireEvent.click(screen.getByRole("button", { name: /Apply 5/ }));
    expect(onApply).toHaveBeenCalledWith(
      { address: "123 Main St", city: "Springfield", state: "IL", zip: "12345", phone: "(555) 555-0100" },
      5,
    );
  });

  it("shows an empty state and Cancel when nothing differs", () => {
    const onCancel = vi.fn();
    render(
      <LookupMergePanel
        current={{ ...cand, address: cand.street }}
        candidate={cand}
        onApply={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByText(/nothing to apply/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});
