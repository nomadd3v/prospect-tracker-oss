// Returns database records filtered to the active list.
import { useMemo } from "react";
import type { DbRecord } from "../types/prospect";
import { useProspects } from "../store/ProspectStore";

/**
 * Returns dbRecords filtered to the active list, or all dbRecords when no list
 * is active. Surfaces that auto-select, auto-rank, or auto-fill records on the
 * user's behalf should consume this instead of `useProspects().dbRecords`.
 */
export function useScopedRecords(): DbRecord[] {
  const { dbRecords, activeListId } = useProspects();
  return useMemo(
    () =>
      activeListId
        ? dbRecords.filter((r) => r.listIds?.includes(activeListId))
        : dbRecords,
    [dbRecords, activeListId],
  );
}
