// Tests for per-rep feature flags.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const mockState: { value: unknown } = { value: { state: "loading" } };
vi.mock("./useCurrentRep", () => ({ useCurrentRep: () => mockState.value }));
vi.mock("../lib/supabase", () => ({ getSupabase: () => null }));

import { useFeature, useFeatures } from "./useFeature";
import { useUiMode, setRepPreview } from "./useUiMode";
import { useRole } from "./useRole";
import { setRepFeatures, __resetRepFeaturesStore } from "./repFeaturesStore";
import { isFeatureEnabled, FEATURES, FEATURE_KEYS } from "../lib/features";
import { REP_CACHE_KEY } from "./repCache";

const ready = (role?: string) => ({
  state: "ready",
  currentRep: { id: "1", name: "X", initials: "X", ...(role ? { role } : {}) },
});

beforeEach(() => {
  localStorage.clear();
  __resetRepFeaturesStore();
  setRepPreview(false);
  mockState.value = { state: "loading" };
});

describe("isFeatureEnabled", () => {
  it("owner without preview sees everything", () => {
    expect(isFeatureEnabled({ key: "plaud", isOwner: true, preview: false, repFeatures: [] })).toBe(true);
  });
  it("owner in preview behaves like a rep", () => {
    expect(isFeatureEnabled({ key: "plaud", isOwner: true, preview: true, repFeatures: [] })).toBe(false);
    expect(isFeatureEnabled({ key: "plaud", isOwner: true, preview: true, repFeatures: ["plaud"] })).toBe(true);
  });
  it("rep sees only listed keys", () => {
    expect(isFeatureEnabled({ key: "plaud", isOwner: false, preview: false, repFeatures: [] })).toBe(false);
    expect(isFeatureEnabled({ key: "plaud", isOwner: false, preview: false, repFeatures: ["plaud"] })).toBe(true);
    expect(isFeatureEnabled({ key: "build_run", isOwner: false, preview: false, repFeatures: ["plaud"] })).toBe(false);
  });
  it("registry keys are unique", () => {
    expect(new Set(FEATURE_KEYS).size).toBe(FEATURES.length);
  });
});

describe("useFeature", () => {
  it("owner sees all features", () => {
    mockState.value = ready("owner");
    const { result } = renderHook(() => useFeature("plaud"));
    expect(result.current).toBe(true);
  });

  it("owner preview hides features, and turning it off restores them", () => {
    mockState.value = ready("owner");
    const { result } = renderHook(() => useFeature("plaud"));
    act(() => setRepPreview(true));
    expect(result.current).toBe(false);
    act(() => setRepPreview(false));
    expect(result.current).toBe(true);
  });

  it("rep without keys sees none; keys switch features on live", () => {
    mockState.value = ready("rep");
    const { result } = renderHook(() => useFeatures());
    expect(result.current("plaud")).toBe(false);
    act(() => setRepFeatures(["plaud"]));
    expect(result.current("plaud")).toBe(true);
    expect(result.current("build_run")).toBe(false);
  });

  it("admin and rows with no role are treated as reps", () => {
    mockState.value = ready("admin");
    expect(renderHook(() => useFeature("plaud")).result.current).toBe(false);
    mockState.value = ready();
    expect(renderHook(() => useFeature("plaud")).result.current).toBe(false);
  });

  it("unknown role (loading, no cache) is a rep", () => {
    mockState.value = { state: "loading" };
    expect(renderHook(() => useFeature("plaud")).result.current).toBe(false);
  });

  it("a rep never gains features from the preview switch", () => {
    mockState.value = ready("rep");
    const { result } = renderHook(() => useFeature("plaud"));
    act(() => setRepPreview(false));
    expect(result.current).toBe(false);
  });
});

describe("useRole while loading", () => {
  it("uses the cached rep role", () => {
    localStorage.setItem(REP_CACHE_KEY, JSON.stringify({ authUser: { id: "u" }, rep: { id: "1", name: "A", initials: "A", role: "owner" } }));
    mockState.value = { state: "loading" };
    const { result } = renderHook(() => useRole());
    expect(result.current).toMatchObject({ role: "owner", isOwner: true, loading: true });
  });
});

describe("useUiMode", () => {
  it("owner is advanced; preview flips to simple", () => {
    mockState.value = ready("owner");
    const { result } = renderHook(() => useUiMode());
    expect(result.current.mode).toBe("advanced");
    act(() => result.current.toggleUiMode());
    expect(result.current.mode).toBe("simple");
    act(() => result.current.toggleUiMode());
    expect(result.current.mode).toBe("advanced");
  });

  it("non-owners are always simple and cannot toggle", () => {
    mockState.value = ready("rep");
    const { result } = renderHook(() => useUiMode());
    expect(result.current.mode).toBe("simple");
    act(() => result.current.toggleUiMode());
    expect(result.current.mode).toBe("simple");
    expect(result.current.isOwner).toBe(false);
  });

  it("unknown role is simple", () => {
    mockState.value = { state: "no-session" };
    expect(renderHook(() => useUiMode()).result.current.mode).toBe("simple");
  });
});
