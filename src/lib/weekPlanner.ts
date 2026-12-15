/**
 * Auto-assign database records to days of the week using proximity clustering.
 */

import type { DbRecord } from "../types/prospect";
import { findDensestAnchor, recordsInRadius } from "./clustering";
import { localTodayStr } from "./date";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

const ZONE_RADIUS = 0.75; // miles — tight cluster
const WIDER_RADIUS = 1.5; // miles — expanded fill

export interface AssignmentResult {
  assignments: { id: string; day: string }[];
  skippedNoCoords: number;
}

/**
 * Assign up to `n` unworked records to a specific day, clustered by proximity.
 */
export function autoAssignDay(
  dbRecords: DbRecord[],
  day: string,
  n: number,
  areaFilter: string,
  excludeIds: Set<string>,
): AssignmentResult {
  const today = localTodayStr();
  const pool = dbRecords.filter((r) => {
    if (excludeIds.has(r.id)) return false;
    if (r.status !== "unworked") return false;
    if (areaFilter !== "all" && r.area !== areaFilter) return false;
    if (r.cooldownDate && r.cooldownDate > today) return false;
    return r.lat !== 0 && r.lng !== 0;
  });

  const noCoords = dbRecords.filter(
    (r) => r.status === "unworked" && (r.lat === 0 || r.lng === 0) && !excludeIds.has(r.id),
  ).length;

  if (pool.length === 0) return { assignments: [], skippedNoCoords: noCoords };

  const anchor = findDensestAnchor(pool, ZONE_RADIUS);
  if (!anchor) return { assignments: [], skippedNoCoords: noCoords };

  // Tight zone fill
  let picks = recordsInRadius(pool, anchor.lat, anchor.lng, ZONE_RADIUS).slice(0, n);

  // Wider fill if needed
  if (picks.length < n) {
    const pickIds = new Set(picks.map((p) => p.id));
    const wider = recordsInRadius(pool, anchor.lat, anchor.lng, WIDER_RADIUS)
      .filter((r) => !pickIds.has(r.id))
      .slice(0, n - picks.length);
    picks = [...picks, ...wider];
  }

  // Fallback: any remaining sorted by distance
  if (picks.length < n) {
    const pickIds = new Set(picks.map((p) => p.id));
    const rest = pool
      .filter((r) => !pickIds.has(r.id))
      .slice(0, n - picks.length);
    picks = [...picks, ...rest];
  }

  return {
    assignments: picks.map((r) => ({ id: r.id, day })),
    skippedNoCoords: noCoords,
  };
}

/**
 * Fill the entire week (Mon-Fri) with `n` records per day.
 */
export function autoFillWeek(
  dbRecords: DbRecord[],
  n: number,
  areaFilter: string,
): AssignmentResult {
  const allAssignments: { id: string; day: string }[] = [];
  const excludeIds = new Set<string>();
  let totalSkipped = 0;

  for (const day of DAYS) {
    const result = autoAssignDay(dbRecords, day, n, areaFilter, excludeIds);
    allAssignments.push(...result.assignments);
    result.assignments.forEach((a) => excludeIds.add(a.id));
    totalSkipped += result.skippedNoCoords;
  }

  return { assignments: allAssignments, skippedNoCoords: totalSkipped };
}

export { DAYS };
