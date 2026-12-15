/**
 * useCurrentRep — resolves the signed-in rep (per-rep authentication).
 *
 * Reads the current Supabase Auth user and joins to bb_prospect.reps
 * via the auth_user_id column. Replaces the
 * old free-text RepPickerModal approach where any caller could mint
 * a fresh UUID and assert any rep identity.
 *
 * State machine returned:
 *   { state: 'loading' }                              — initial check / token refresh in flight
 *   { state: 'no-session' }                           — user must sign in
 *   { state: 'awaiting-onboarding', authUser, email } — signed in but no rep mapping (admin must link)
 *   { state: 'ready', currentRep, authUser }          — fully authenticated + mapped

 */

import { useEffect, useState } from "react";
import { isAuthRetryableFetchError, type User } from "@supabase/supabase-js";
import type { Rep, Role } from "../types/prospect";
import { getSupabase, isSupabaseEnabled } from "../lib/supabase";
import { REP_CACHE_KEY, readCachedRep, type CachedRep } from "./repCache";

export type CurrentRepState =
  | { state: "loading" }
  | { state: "no-session" }
  | { state: "awaiting-onboarding"; authUser: User; email: string }
  | { state: "ready"; currentRep: Rep; authUser: User };

interface RepRow {
  id: string;
  name: string;
  initials: string;
  auth_user_id: string | null;
  role: Role | null;
}

export { REP_CACHE_KEY };

function writeCachedRep(c: CachedRep): void {
  try {
    localStorage.setItem(REP_CACHE_KEY, JSON.stringify(c));
  } catch {
    /* quota — offline start just won't be cached */
  }
}

function clearCachedRep(): void {
  try {
    localStorage.removeItem(REP_CACHE_KEY);
  } catch {
    /* ignore */
  }
}

/** `failed` = the lookup itself errored (offline), as opposed to "no row". */
async function fetchRepForAuthUser(
  authUserId: string,
): Promise<{ rep: Rep | null; failed: boolean }> {
  const sb = getSupabase();
  if (!sb) return { rep: null, failed: true };
  try {
    const { data, error } = await sb
      .from("reps")
      .select("id, name, initials, auth_user_id, role")
      .eq("auth_user_id", authUserId)
      .maybeSingle<RepRow>();
    if (error) return { rep: null, failed: true };
    if (!data) return { rep: null, failed: false };
    return {
      rep: { id: data.id, name: data.name, initials: data.initials, role: data.role ?? "rep" },
      failed: false,
    };
  } catch {
    return { rep: null, failed: true };
  }
}

export function useCurrentRep(): CurrentRepState {
  // Lazy initial state — if Supabase isn't configured, skip the loading
  // dance entirely. Otherwise start in "loading" while the effect
  // resolves the auth session.
  const [state, setState] = useState<CurrentRepState>(() =>
    isSupabaseEnabled() ? { state: "loading" } : { state: "no-session" }
  );

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;

    let cancelled = false;

    async function resolveSession(authUser: User | null) {
      if (cancelled) return;
      if (!authUser) {
        setState({ state: "no-session" });
        return;
      }
      const { rep, failed } = await fetchRepForAuthUser(authUser.id);
      if (cancelled) return;
      if (!rep && failed) {
        const cached = readCachedRep();
        if (cached && cached.authUser.id === authUser.id) {
          setState({ state: "ready", currentRep: cached.rep, authUser });
          return;
        }
      }
      if (!rep) {
        if (!failed) clearCachedRep();
        setState({
          state: "awaiting-onboarding",
          authUser,
          email: authUser.email ?? "",
        });
        return;
      }
      writeCachedRep({ authUser, rep });
      setState({ state: "ready", currentRep: rep, authUser });
    }

    // Network failure (not a real auth rejection): fall back to the cached
    // rep so the field app still opens with no signal.
    function resolveOffline() {
      if (cancelled) return;
      const cached = readCachedRep();
      setState(
        cached
          ? { state: "ready", currentRep: cached.rep, authUser: cached.authUser }
          : { state: "no-session" },
      );
    }

    // 1) initial load — check existing session
    sb.auth
      .getUser()
      .then(({ data, error }) => {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        if (error && (isAuthRetryableFetchError(error) || offline)) resolveOffline();
        else resolveSession(data.user);
      })
      .catch(() => resolveOffline());

    // 2) subscribe to auth state changes (sign-in, sign-out, token refresh).
    // INITIAL_SESSION is skipped: getUser() above owns the initial load, and
    // offline the listener reports a null session while the stored one is
    // only waiting on a refresh.
    const { data: subscription } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      if (event === "SIGNED_OUT") clearCachedRep();
      resolveSession(session?.user ?? null);
    });

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, []);

  return state;
}
