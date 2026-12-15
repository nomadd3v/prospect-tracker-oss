// Derive behavioral signals for a VPT record by joining against its canvass-stop
// history. Pure function — no side effects, no I/O.
//
// The AI prioritization layer uses these signals. They are derived at call
// time rather than persisted, so they can never go stale.

import type { CanvassStop, CanvassStatus } from "../types/prospect";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Statuses that signal the rep intended to return but hasn't. */
const OVERDUE_STATUSES = new Set<CanvassStatus>([
  "come_back",
  "dmu_unavailable",
]);

const OVERDUE_THRESHOLD_DAYS = 7;
const MAX_RECENT_NOTES = 2;
const NOTE_TRUNCATE_CHARS = 200;
const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RecentNote {
  ts: string;
  text: string;
}

export interface DerivedSignals {
  lastContact: string | null;
  touchCount: number;
  daysSinceContact: number | null;
  isOverdue: boolean;
  recentNotes: RecentNote[];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Derive behavioral signals for a given record ID by scanning its associated
 * canvass stops.
 *
 * @param recordId - The `db_records.id` (raw Google Place ID, no prefix)
 * @param stops    - All canvass stops to search (filtered internally)
 * @param now      - Injected for determinism in tests (defaults to current time)
 */
export function deriveSignals(
  recordId: string,
  stops: CanvassStop[],
  now: Date = new Date(),
): DerivedSignals {
  const related = stops.filter((s) => s.fromDbId === recordId);
  if (related.length === 0) {
    return { lastContact: null, touchCount: 0, daysSinceContact: null, isOverdue: false, recentNotes: [] };
  }

  const lastContact = pickLastContact(related);
  const touchCount = related.reduce((acc, s) => acc + countHumanTouches(s), 0);
  const daysSinceContact = lastContact ? diffInDays(now, new Date(lastContact)) : null;
  const isOverdue = related.some((s) => isStopOverdue(s, now));
  const recentNotes = pickRecentNotes(related);

  return { lastContact, touchCount, daysSinceContact, isOverdue, recentNotes };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function pickLastContact(stops: CanvassStop[]): string | null {
  let latest: string | null = null;
  for (const s of stops) {
    if (s.updatedAt && (!latest || s.updatedAt > latest)) latest = s.updatedAt;
  }
  return latest;
}

// BUSINESS RULE: system-generated notes don't count as human touches — only
// notes the rep typed themselves.
function countHumanTouches(stop: CanvassStop): number {
  return stop.notesLog.filter((n) => !n.system).length;
}

function isStopOverdue(stop: CanvassStop, now: Date): boolean {
  if (!OVERDUE_STATUSES.has(stop.status)) return false;
  const contactTs = stop.updatedAt || stop.createdAt;
  if (!contactTs) return false;
  return diffInDays(now, new Date(contactTs)) >= OVERDUE_THRESHOLD_DAYS;
}

function pickRecentNotes(stops: CanvassStop[]): RecentNote[] {
  const notes: RecentNote[] = [];
  for (const s of stops) {
    for (const n of s.notesLog) {
      if (n.system || !n.text) continue;
      notes.push({ ts: n.timestamp, text: String(n.text).slice(0, NOTE_TRUNCATE_CHARS) });
    }
  }
  notes.sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));
  return notes.slice(0, MAX_RECENT_NOTES);
}

function diffInDays(a: Date, b: Date): number {
  return Math.floor((a.getTime() - b.getTime()) / MS_PER_DAY);
}
