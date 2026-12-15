/**
 * endDay.ts — Pure helpers for the End-of-Day workflow.
 *
 * Extracted from CanvassTab.tsx so the dispatch logic and summary
 * computation can be unit-tested without a React environment.
 *
 * Day logs are stored in bb_prospect.day_logs via the store's
 * useEffect sync (ADD_DAY_LOG → db.dayLogs.upsert). Come-back and
 * DMU stops stay in canvass_stops with their existing status; setting
 * followUpDate = TODAY surfaces them in the Follow-Up panel on the next
 * session open.
 */

import type { CanvassStop, CanvassStatus, DbRecord } from "../types/prospect";
import { localDateStr } from "../lib/date";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DaySummary {
  total: number;
  visited: number;
  converted: number;
  noAnswers: number;
  notInterested: number;
  comeBack: number;    // come_back + dmu_unavailable
  notVisited: number;
}

export interface EndDayPlan {
  /** Stops to delete from the queue (not_visited, no_answer, not_interested). */
  toDelete: string[];
  /** Stops to keep with followUpDate set (come_back, dmu_unavailable). */
  toFollowUp: Array<{ id: string; followUpDate: string }>;
  /** DB record updates for stops linked to a db_records row. */
  dbUpdates: Array<{
    id: string;
    updates: Partial<DbRecord>;
  }>;
  summary: DaySummary;
}

// ---------------------------------------------------------------------------
// computeDaySummary — derive counts from today's stops
// ---------------------------------------------------------------------------

export function computeDaySummary(todayStops: CanvassStop[]): DaySummary {
  const total = todayStops.length;
  const visited = todayStops.filter((s) => s.status !== "not_visited").length;
  const converted = todayStops.filter((s) => s.status === "converted").length;
  const noAnswers = todayStops.filter((s) => s.status === "no_answer").length;
  const notInterested = todayStops.filter((s) => s.status === "not_interested").length;
  const comeBack = todayStops.filter(
    (s) => s.status === "come_back" || s.status === "dmu_unavailable",
  ).length;
  const notVisited = todayStops.filter((s) => s.status === "not_visited").length;
  return { total, visited, converted, noAnswers, notInterested, comeBack, notVisited };
}

// ---------------------------------------------------------------------------
// FOLLOW_UP_STATUSES — statuses that move a stop to the follow-up queue
// ---------------------------------------------------------------------------

const FOLLOW_UP_STATUSES = new Set<CanvassStatus>(["come_back", "dmu_unavailable"]);

// ---------------------------------------------------------------------------
// buildEndDayPlan — compute what actions to take without side effects
// ---------------------------------------------------------------------------

export function buildEndDayPlan(todayStops: CanvassStop[], today: string): EndDayPlan {
  const toDelete: string[] = [];
  const toFollowUp: EndDayPlan["toFollowUp"] = [];
  const dbUpdates: EndDayPlan["dbUpdates"] = [];

  for (const stop of todayStops) {
    switch (stop.status) {
      case "not_visited":
        // Return to DB pool as unworked — clear day assignment
        if (stop.fromDbId) {
          dbUpdates.push({
            id: stop.fromDbId,
            updates: { status: "unworked" as const, dayAssigned: "" },
          });
        }
        toDelete.push(stop.id);
        break;

      case "come_back":
      case "dmu_unavailable":
        // Keep in canvass_stops with followUpDate = today so FollowUpPanel picks them up
        toFollowUp.push({ id: stop.id, followUpDate: today });
        break;

      case "no_answer":
        // Log visit, return to DB pool
        if (stop.fromDbId) {
          dbUpdates.push({
            id: stop.fromDbId,
            updates: {
              status: "unworked" as const,
              dayAssigned: "",
              notes: appendNote(stop.notes, today, "No answer"),
            },
          });
        }
        toDelete.push(stop.id);
        break;

      case "not_interested": {
        // Log visit, 30-day cooldown, return to DB pool
        const cooldownDate = new Date();
        cooldownDate.setDate(cooldownDate.getDate() + 30);
        if (stop.fromDbId) {
          dbUpdates.push({
            id: stop.fromDbId,
            updates: {
              status: "unworked" as const,
              dayAssigned: "",
              cooldownDate: localDateStr(cooldownDate),
              notes: appendNote(stop.notes, today, "Not interested"),
            },
          });
        }
        toDelete.push(stop.id);
        break;
      }

      // converted, dropped_folder, wrong_type, permanently_closed, etc. — leave as-is
      default:
        break;
    }
  }

  return { toDelete, toFollowUp, dbUpdates, summary: computeDaySummary(todayStops) };
}

// ---------------------------------------------------------------------------
// followUpStatuses — exported for tests
// ---------------------------------------------------------------------------

export function isFollowUpStatus(status: CanvassStatus): boolean {
  return FOLLOW_UP_STATUSES.has(status);
}

// ---------------------------------------------------------------------------
// appendNote — helper: add a datestamped line to existing notes
// ---------------------------------------------------------------------------

function appendNote(existing: string, date: string, label: string): string {
  const line = `${date}: ${label}`;
  return existing ? `${existing}\n${line}` : line;
}
