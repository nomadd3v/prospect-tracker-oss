// Tests for role resolution (least-privilege defaults).
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const mockState: { value: unknown } = { value: { state: "loading" } };
vi.mock("./useCurrentRep", () => ({
  useCurrentRep: () => mockState.value,
}));

import { useRole } from "./useRole";

describe("useRole", () => {
  it("defaults to rep (least privilege) while loading", () => {
    mockState.value = { state: "loading" };
    const { result } = renderHook(() => useRole());
    expect(result.current).toMatchObject({ role: "rep", isOwner: false, isAdmin: false, isElevated: false, loading: true });
  });

  it("defaults to rep with no session", () => {
    mockState.value = { state: "no-session" };
    const { result } = renderHook(() => useRole());
    expect(result.current.role).toBe("rep");
  });

  it("reads owner from a ready session", () => {
    mockState.value = { state: "ready", currentRep: { id: "1", name: "Alex", initials: "AN", role: "owner" } };
    const { result } = renderHook(() => useRole());
    expect(result.current).toMatchObject({ role: "owner", isOwner: true, isAdmin: false, isElevated: true, loading: false });
  });

  it("reads admin from a ready session", () => {
    mockState.value = { state: "ready", currentRep: { id: "2", name: "Sam", initials: "SM", role: "admin" } };
    const { result } = renderHook(() => useRole());
    expect(result.current).toMatchObject({ role: "admin", isOwner: false, isAdmin: true, isElevated: true });
  });

  it("falls back to rep when a ready session's reps row has no role yet", () => {
    mockState.value = { state: "ready", currentRep: { id: "3", name: "Riley", initials: "RL" } };
    const { result } = renderHook(() => useRole());
    expect(result.current).toMatchObject({ role: "rep", isElevated: false });
  });
});
