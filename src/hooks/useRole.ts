/**
 * useRole — thin read of the current rep's role (owner > admin > rep), built on useCurrentRep. Least-privilege default: no
 * session, no rep mapping yet, or a reps row with no role all read as
 * "rep" so a loading/edge state never silently grants more than intended.
 *
 * "owner" is the owner's personal tier above admin, set directly in the DB
 * and not grantable from the UI.
 */

import { useCurrentRep } from "./useCurrentRep";
import type { Role } from "../types/prospect";
import { readCachedRep } from "./repCache";

export interface RoleState {
  role: Role;
  isOwner: boolean;
  isAdmin: boolean;
  /** owner or admin -- the "elevated" tier for UI that should hide from a
   * plain rep (e.g. a future admin menu). */
  isElevated: boolean;
  loading: boolean;
}

export function useRole(): RoleState {
  const repState = useCurrentRep();
  const loading = repState.state === "loading";
  // While the session resolves, trust the cached rep role (so the owner does not
  // flash as a rep and a rep never flashes as owner); unknown reads as "rep".
  const role: Role =
    repState.state === "ready"
      ? repState.currentRep.role ?? "rep"
      : loading
        ? readCachedRep()?.rep.role ?? "rep"
        : "rep";
  return {
    role,
    isOwner: role === "owner",
    isAdmin: role === "admin",
    isElevated: role === "owner" || role === "admin",
    loading,
  };
}
