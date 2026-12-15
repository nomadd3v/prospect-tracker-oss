// Field working-set constants + pure helpers.
// Kept out of the component/store files so react-refresh stays happy and
// the pieces are unit-testable without rendering anything.

import type { AccountFollowUp, CanvassStop, DbPriority, DbRecord } from "../types/prospect";

/** Working-set stop window (rule 2): canvass stops dated [today-7, today+14]. */
export const WORKING_SET_STOP_WINDOW = { pastDays: 7, futureDays: 14 } as const;

/** Batch sizes offered when pulling records to the field. */
export const PULL_COUNTS = [10, 25, 50] as const;
export type PullCount = (typeof PULL_COUNTS)[number];

/** Priority filters offered when pulling records to the field. */
export const PULL_PRIORITIES: ReadonlyArray<{ value: DbPriority | "any"; label: string }> = [
  { value: "any", label: "Any" },
  { value: "fire", label: "Fire" },
  { value: "hot", label: "Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
];

/**
 * Pulled records eligible for release: still unworked and not referenced by
 * any canvass stop (`stopFromDbIds` = every `fromDbId` in local stops).
 */
export function releasablePulls(
  dbRecords: readonly DbRecord[],
  stopFromDbIds: ReadonlySet<string>,
): DbRecord[] {
  return dbRecords.filter(
    (r) => !!r.metadata?.fieldPull && r.status === "unworked" && !stopFromDbIds.has(r.id),
  );
}

/** Every db_record id referenced by a local stop or follow-up (lead linkage runs through follow-ups). */
export function referencedDbIds(
  canvassStops: readonly Pick<CanvassStop, "fromDbId">[],
  followUps: readonly Pick<AccountFollowUp, "dbRecordId">[] = [],
): Set<string> {
  const s = new Set<string>();
  for (const stop of canvassStops) if (stop.fromDbId) s.add(stop.fromDbId);
  for (const fu of followUps) if (fu.dbRecordId) s.add(fu.dbRecordId);
  return s;
}

/**
 * Has a rep put anything of their own on this record? Notes, any verified
 * field, a planned day, tags or list membership all count — such a record
 * is "worked" for check-in purposes even while `status` is still unworked.
 */
export function hasRepInput(r: DbRecord): boolean {
  return !!(
    r.notes.trim() ||
    r.verifiedPhone ||
    r.verifiedEmail ||
    r.verifiedContactName ||
    r.verifiedContactTitle ||
    r.dayAssigned ||
    (r.tags && r.tags.length) ||
    (r.listIds && r.listIds.length) ||
    r.referralSource
  );
}

/**
 * check-in rule: pulled records that can be DELETED from db_records
 * (server + local) because nothing would be lost — still `unworked`, not
 * referenced by any stop or follow-up, and carrying no rep input. The
 * universe keeps the scrape data, so a checked-in record can be pulled again.
 */
export function releasableCheckouts(
  dbRecords: readonly DbRecord[],
  referencedIds: ReadonlySet<string>,
): DbRecord[] {
  return releasablePulls(dbRecords, referencedIds).filter((r) => !hasRepInput(r));
}
