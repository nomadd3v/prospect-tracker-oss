import type { User } from "@supabase/supabase-js";
import type { Rep } from "../types/prospect";

// Last good (authUser, rep) pair, so a cold start with no signal opens the
// app instead of the sign-in / awaiting-onboarding wall. The Supabase
// session itself already lives in localStorage; this adds only the rep row.
export const REP_CACHE_KEY = "bb-current-rep";

export interface CachedRep {
  authUser: User;
  rep: Rep;
}

export function readCachedRep(): CachedRep | null {
  try {
    const raw = localStorage.getItem(REP_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CachedRep) : null;
  } catch {
    return null;
  }
}

