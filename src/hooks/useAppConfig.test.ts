/**
 * Unit tests for useAppConfig.
 *
 * Verifies that:
 * 1. Hook loads config from Supabase on mount.
 * 2. update() coalesces rapid calls into a single debounced write.
 * 3. Only one upsert fires after N quick update() calls (debounce behaviour).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAppConfig } from "./useAppConfig";
import type { AppConfigRow } from "../lib/supabase";

// ---------------------------------------------------------------------------
// Supabase mock
// ---------------------------------------------------------------------------

const mockUpsert = vi.fn().mockResolvedValue({ error: null });
const mockMaybeSingle = vi.fn();
const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle });
const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
const mockFrom = vi.fn().mockReturnValue({
  select: mockSelect,
  upsert: mockUpsert,
});

vi.mock("../lib/supabase", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DEFAULT_ROW: AppConfigRow = {
  id: 1,
  rxl_start_choice: "gps",
  rxl_end_choice: "none",
  rxl_home_addr: "",
  rxl_work_addr: "",
  fill_near_count: 8,
  fill_near_radius: 3,
  rep_features: [],
  updated_at: "2026-01-01T00:00:00Z",
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("useAppConfig", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Default: return the singleton row
    mockMaybeSingle.mockResolvedValue({ data: DEFAULT_ROW, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads config from Supabase on mount", async () => {
    const row: AppConfigRow = {
      ...DEFAULT_ROW,
      rxl_start_choice: "home",
      rxl_home_addr: "123 Main St",
    };
    mockMaybeSingle.mockResolvedValue({ data: row, error: null });

    const { result } = renderHook(() => useAppConfig());

    // Initially loading
    expect(result.current.loading).toBe(true);

    // Wait for the async fetch
    await act(async () => { await Promise.resolve(); });

    expect(result.current.loading).toBe(false);
    expect(result.current.config.rxlStartChoice).toBe("home");
    expect(result.current.config.rxlHomeAddr).toBe("123 Main St");
  });

  it("debounces multiple rapid update() calls into a single upsert", async () => {
    const { result } = renderHook(() => useAppConfig());
    await act(async () => { await Promise.resolve(); });

    // Fire 5 rapid updates
    act(() => {
      result.current.update({ rxlStartChoice: "home" });
      result.current.update({ rxlStartChoice: "work" });
      result.current.update({ rxlHomeAddr: "456 Oak Ave" });
      result.current.update({ rxlStartChoice: "gps" });
      result.current.update({ rxlWorkAddr: "789 Pine Rd" });
    });

    // Upsert should NOT have fired yet
    expect(mockUpsert).not.toHaveBeenCalled();

    // Advance past the 500ms debounce
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });

    // Exactly ONE upsert should have fired
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const calledWith = mockUpsert.mock.calls[0][0] as AppConfigRow[];
    expect(calledWith[0].id).toBe(1);
    expect(calledWith[0].rxl_work_addr).toBe("789 Pine Rd");
  });

  it("reflects optimistic state immediately before flush", async () => {
    const { result } = renderHook(() => useAppConfig());
    await act(async () => { await Promise.resolve(); });

    act(() => {
      result.current.update({ rxlStartChoice: "work" });
    });

    // State is updated immediately (optimistic)
    expect(result.current.config.rxlStartChoice).toBe("work");
    // But no write yet
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("flushes on unmount to avoid data loss", async () => {
    const { result, unmount } = renderHook(() => useAppConfig());
    await act(async () => { await Promise.resolve(); });

    act(() => {
      result.current.update({ rxlEndChoice: "home" });
    });

    // Unmount before debounce fires
    unmount();

    // The flush-on-unmount should have triggered a write
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });
});
