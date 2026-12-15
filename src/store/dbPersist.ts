// Pure write planner for the db_records persist effect in ProspectStore.tsx
// ("dirty-only writes").
//
// Previously the persist effect upserted the WHOLE dbRecords array on
// every change (1,928 rows / ~9 MB from a phone for a one-field edit). The
// reducer now keeps a ledger of ids it actually touched (`dirtyDbIds`) and
// ids it removed from local state WITHOUT meaning "delete remotely"
// (`evictedDbIds` — working-set trims on hydrate, and released pulls). This
// planner turns that ledger + the previous id snapshot into the exact rows
// to upsert and ids to delete. Kept pure so it is unit-testable without
// rendering the provider.

import type { DbRecord } from "../types/prospect";

export interface DbPersistInput {
  records: readonly DbRecord[];
  dirtyIds: ReadonlySet<string>;
  evictedIds: ReadonlySet<string>;
  /** Ids present in local state the last time the effect ran. */
  prevIds: ReadonlySet<string>;
}

export interface DbPersistPlan {
  upsert: DbRecord[];
  delete: string[];
  /** True when the 25%-of-corpus safety brake suppressed the delete list. */
  brakeTripped: boolean;
  /** True when local state went from >0 to 0 rows (RESET_ALL) — skip remote. */
  resetSkipped: boolean;
  /** The id snapshot the caller should carry forward. */
  nextPrevIds: Set<string>;
}

/** Delete-sweep safety brake (unchanged from the original whole-array effect). */
export const DELETE_BRAKE_MIN_CORPUS = 100;
export const DELETE_BRAKE_FRACTION = 0.25;

export function planDbRecordPersist(input: DbPersistInput): DbPersistPlan {
  const currIds = new Set(input.records.map((r) => r.id));
  const empty: DbPersistPlan = {
    upsert: [],
    delete: [],
    brakeTripped: false,
    resetSkipped: false,
    nextPrevIds: currIds,
  };

  // RESET_ALL wipes the array locally but prevIds still holds all old IDs.
  // Skipping remote deletes here prevents "Reset all data" from nuking
  // field data in Supabase.
  if (currIds.size === 0 && input.prevIds.size > 0) {
    return { ...empty, resetSkipped: true };
  }

  const deleted = [...input.prevIds].filter(
    (id) => !currIds.has(id) && !input.evictedIds.has(id),
  );
  // Safety brake: if the diff claims to remove a large chunk of the corpus in
  // a single effect run, that's almost always a truncated fetch or a reducer
  // bug, not a legitimate bulk delete. Skip the server-side delete and log,
  // so silent data-loss can't recur.
  const prevSize = input.prevIds.size;
  const brakeTripped =
    prevSize >= DELETE_BRAKE_MIN_CORPUS && deleted.length > prevSize * DELETE_BRAKE_FRACTION;

  const upsert = input.dirtyIds.size
    ? input.records.filter((r) => input.dirtyIds.has(r.id))
    : [];

  return {
    upsert,
    delete: brakeTripped ? [] : deleted,
    brakeTripped,
    resetSkipped: false,
    nextPrevIds: currIds,
  };
}
