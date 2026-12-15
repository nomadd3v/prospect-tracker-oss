// Tests for useCurrentRep when the app starts offline.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { AuthRetryableFetchError } from "@supabase/supabase-js";

const user = { id: "auth-riley", email: "riley@example.com" };
const rep = { id: "rep-riley", name: "Riley", initials: "RL", role: "rep" as const };

const sb = {
  getUser: vi.fn(),
  repLookup: vi.fn(),
};

vi.mock("../lib/supabase", () => ({
  isSupabaseEnabled: () => true,
  getSupabase: () => ({
    auth: {
      getUser: sb.getUser,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: sb.repLookup }) }),
    }),
  }),
}));

import { useCurrentRep, REP_CACHE_KEY } from "./useCurrentRep";

describe("useCurrentRep offline start", () => {
  beforeEach(() => {
    localStorage.clear();
    sb.getUser.mockReset();
    sb.repLookup.mockReset();
  });

  it("caches the rep after an online start", async () => {
    sb.getUser.mockResolvedValue({ data: { user }, error: null });
    sb.repLookup.mockResolvedValue({ data: { ...rep, auth_user_id: user.id }, error: null });
    const { result } = renderHook(() => useCurrentRep());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(JSON.parse(localStorage.getItem(REP_CACHE_KEY)!).rep.id).toBe(rep.id);
  });

  it("opens from the cache when getUser fails on the network", async () => {
    localStorage.setItem(REP_CACHE_KEY, JSON.stringify({ authUser: user, rep }));
    sb.getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    const { result } = renderHook(() => useCurrentRep());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.state === "ready" && result.current.currentRep.id).toBe(rep.id);
  });

  it("opens from the cache when the reps lookup fails offline", async () => {
    localStorage.setItem(REP_CACHE_KEY, JSON.stringify({ authUser: user, rep }));
    sb.getUser.mockResolvedValue({ data: { user }, error: null });
    sb.repLookup.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    const { result } = renderHook(() => useCurrentRep());
    await waitFor(() => expect(result.current.state).toBe("ready"));
  });

  it("still shows sign-in on a network failure with nothing cached", async () => {
    sb.getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    const { result } = renderHook(() => useCurrentRep());
    await waitFor(() => expect(result.current.state).toBe("no-session"));
  });

  it("drops the cache when the reps row is really gone", async () => {
    localStorage.setItem(REP_CACHE_KEY, JSON.stringify({ authUser: user, rep }));
    sb.getUser.mockResolvedValue({ data: { user }, error: null });
    sb.repLookup.mockResolvedValue({ data: null, error: null });
    const { result } = renderHook(() => useCurrentRep());
    await waitFor(() => expect(result.current.state).toBe("awaiting-onboarding"));
    expect(localStorage.getItem(REP_CACHE_KEY)).toBeNull();
  });
});
