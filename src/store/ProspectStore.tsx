// Central app store: reducer, local persistence, hydration from Supabase and per-row sync.
import { createContext, useContext, useReducer, useEffect, useRef, useState, useCallback, type ReactNode } from "react";
import type {
  ProspectLead, Activity, Stage, FollowUp,
  CanvassStop, CanvassStatus,
  DbRecord, DbPriority, DayLog, ListRow,
  AccountFollowUp, FollowUpType, RecordMetadata,
} from "../types/prospect";
import { loadFromStorage, saveToStorage } from "../lib/storage";
import { generateId } from "../lib/uuid";
import { localTodayStr } from "../lib/date";
import { haversine } from "../lib/clustering";
import { planDbRecordPersist } from "./dbPersist";
import { WORKING_SET_STOP_WINDOW } from "../lib/fieldWorkingSet";

const DEDUP_RADIUS_MI = 50 / 5280;
import {
  db, isSupabaseEnabled, notifySyncError,
  rowToLead, rowToCanvass, rowToDbRecord, rowToDayLog, rowToListRow,
} from "../lib/supabase";

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------

interface CRMState {
  leads: ProspectLead[];
  canvassStops: CanvassStop[];
  dbRecords: DbRecord[];
  dayLogs: DayLog[];
  blocklist: string[];
  lists: ListRow[];
  activeListId: string | null;
  followUps: AccountFollowUp[];
  /**
   * Write ledger for db_records (dirty-only writes). `dirtyDbIds` =
   * ids a reducer case actually changed since the last persist; the persist
   * effect upserts ONLY those rows. `evictedDbIds` = ids removed from local
   * state that must NOT be deleted remotely (working-set trim on hydrate,
   * released pulls). Both are cleared by DB_WRITES_FLUSHED after the effect
   * has acted on them.
   */
  dirtyDbIds: Set<string>;
  evictedDbIds: Set<string>;
}

/** How much of db_records the provider hydrates — see SurfaceConfig.hydrationScope. */
export type HydrationScope = "full" | "working";


const STORAGE_KEYS = {
  leads: "bb-prospects",
  canvass: "bb-canvass",
  dbRecords: "bb-db-records",
  dayLogs: "bb-day-logs",
  blocklist: "bb-blocklist",
  followUps: "bb-follow-ups",
};

function loadInitialState(): CRMState {
  return {
    leads: loadFromStorage<ProspectLead[]>(STORAGE_KEYS.leads, []),
    canvassStops: loadFromStorage<CanvassStop[]>(STORAGE_KEYS.canvass, []),
    dbRecords: loadFromStorage<DbRecord[]>(STORAGE_KEYS.dbRecords, []),
    dayLogs: loadFromStorage<DayLog[]>(STORAGE_KEYS.dayLogs, []),
    blocklist: loadFromStorage<string[]>(STORAGE_KEYS.blocklist, []),
    lists: [],
    activeListId: null,
    followUps: loadFromStorage<AccountFollowUp[]>(STORAGE_KEYS.followUps, []),
    dirtyDbIds: new Set(),
    evictedDbIds: new Set(),
  };
}

/** Union `ids` into the dirty ledger (new Set — reducer state stays immutable). */
function markDirty(state: CRMState, ids: Iterable<string>): Set<string> {
  const next = new Set(state.dirtyDbIds);
  for (const id of ids) next.add(id);
  return next;
}

/** Union `ids` into the evicted ledger. */
function markEvicted(state: CRMState, ids: Iterable<string>): Set<string> {
  const next = new Set(state.evictedDbIds);
  for (const id of ids) next.add(id);
  return next;
}

/** Add n calendar days to a YYYY-MM-DD string, returns YYYY-MM-DD. */
function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/** Returns true if an open follow-up of `type` already exists for this account+stop pair. */
function hasPendingFollowUp(
  followUps: AccountFollowUp[],
  dbRecordId: string,
  canvassStopId: string,
  type: FollowUpType,
): boolean {
  return followUps.some(
    (fu) =>
      !fu.completed &&
      fu.dbRecordId === dbRecordId &&
      fu.canvassStopId === canvassStopId &&
      fu.type === type,
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

type HydrateData = Partial<Omit<CRMState, "activeListId" | "dirtyDbIds" | "evictedDbIds">>;

type Action =
  // Leads
  | { type: "ADD_LEAD"; lead: Omit<ProspectLead, "id" | "activities" | "followUps" | "createdAt" | "updatedAt">; /** Pre-assigned id so a caller can link to the new lead (field media). */ id?: string }
  | { type: "UPDATE_LEAD"; id: string; updates: Partial<ProspectLead> }
  | { type: "MOVE_STAGE"; id: string; stage: Stage }
  | { type: "DELETE_LEAD"; id: string }
  | { type: "ADD_ACTIVITY"; leadId: string; activity: Omit<Activity, "id" | "timestamp"> }
  | { type: "ADD_FOLLOW_UP"; leadId: string; followUp: Omit<FollowUp, "id" | "createdAt"> }
  | { type: "COMPLETE_FOLLOW_UP"; leadId: string; followUpId: string }
  | { type: "IMPORT_LEADS"; leads: ProspectLead[] }
  // Canvass
  | { type: "ADD_STOP"; stop: Omit<CanvassStop, "id" | "notesLog" | "history" | "convertedLeadId" | "createdAt" | "updatedAt">; /** Pre-assigned id so a caller can link to the new stop (field media). */ id?: string }
  | { type: "UPDATE_STOP"; id: string; updates: Partial<CanvassStop> }
  | { type: "UPDATE_STOP_STATUS"; id: string; status: CanvassStatus; note?: string }
  | { type: "REORDER_STOPS"; ids: string[] }
  | { type: "DELETE_STOP"; id: string }
  | { type: "DELETE_STOPS_BULK"; ids: string[] }
  | { type: "ADD_STOP_NOTE"; stopId: string; text: string }
  | { type: "CONVERT_STOP_TO_LEAD"; stopId: string; lead: Omit<ProspectLead, "id" | "activities" | "followUps" | "createdAt" | "updatedAt"> }
  | { type: "IMPORT_STOPS"; stops: CanvassStop[] }
  // Database
  /** `pristine`: rows already persisted server-side (e.g. a field pull) — add locally without dirtying. */
  | { type: "ADD_DB_RECORDS"; records: DbRecord[]; pristine?: boolean }
  /** Drop records from LOCAL state only (no remote delete) — released field pulls. */
  | { type: "RELEASE_DB_RECORDS"; ids: string[] }
  /** Persist effect acknowledgement — clears the ids it just wrote/evicted from the ledger. */
  | { type: "DB_WRITES_FLUSHED"; dirty: string[]; evicted: string[] }
  | { type: "UPDATE_DB_RECORD"; id: string; updates: Partial<DbRecord> }
  | { type: "TOGGLE_DB_INACTIVE"; id: string; inactive: boolean }
  | { type: "DELETE_DB_RECORDS"; ids: string[] }
  | { type: "BULK_UPDATE_DB_STATUS"; ids: string[]; status: DbRecord["status"] }
  | { type: "APPLY_RERANK"; ranks: { id: string; rankScore: number; rankBand: DbPriority; rankVersion: string }[] }
  | { type: "BACKFILL_METADATA"; patches: { id: string; patch: Partial<RecordMetadata> }[] }
  | { type: "BULK_ASSIGN_DAY"; ids: string[]; day: string }
  | { type: "BULK_SET_GROUP"; ids: string[]; group: string }
  | { type: "REASSIGN_AREAS_FROM_ADDRESS" }
  | { type: "DB_TO_CANVASS"; ids: string[]; date: string }
  | { type: "BATCH_UPDATE_DB_COORDS"; updates: { id: string; lat: number; lng: number }[] }
  | { type: "IMPORT_DB_RECORDS"; records: DbRecord[] }
  // Day Logs
  | { type: "ADD_DAY_LOG"; log: Omit<DayLog, "id" | "createdAt"> }
  // Blocklist
  | { type: "ADD_TO_BLOCKLIST"; names: string[] }
  | { type: "REMOVE_FROM_BLOCKLIST"; name: string }
  // Lists
  | { type: "UPSERT_LIST"; row: ListRow }
  | { type: "DELETE_LIST"; id: string }
  | { type: "SET_ACTIVE_LIST"; id: string | null }
  | { type: "SET_RECORD_LIST_IDS"; recordId: string; listIds: string[] }
  // Account follow-up pipeline
  | { type: "ADD_ACCOUNT_FOLLOW_UP"; followUp: Omit<AccountFollowUp, "id" | "createdAt" | "updatedAt"> }
  | { type: "COMPLETE_ACCOUNT_FOLLOW_UP"; id: string }
  | { type: "RESCHEDULE_ACCOUNT_FOLLOW_UP"; id: string; date: string }
  | { type: "DELETE_ACCOUNT_FOLLOW_UP"; id: string }
  | { type: "STAMP_AGING_WARNED"; id: string }
  | { type: "UPDATE_FOLLOW_UP_NOTE"; id: string; note: string }
  | { type: "CHANGE_ACCOUNT_FOLLOW_UP_TYPE"; id: string; followUpType: FollowUpType }
  // Snapshot restore
  | { type: "RESTORE_SNAPSHOT"; data: { leads: ProspectLead[]; canvassStops: CanvassStop[]; dbRecords: DbRecord[]; dayLogs: DayLog[]; blocklist: string[] } }
  // Demote lead to canvass
  | { type: "DEMOTE_LEAD_TO_CANVASS"; leadId: string; stop: Omit<CanvassStop, "id" | "notesLog" | "history" | "convertedLeadId" | "createdAt" | "updatedAt"> }
  // Supabase hydration
  | { type: "HYDRATE"; data: HydrateData }
  // Bulk
  | { type: "RESET_ALL" };

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

/**
 * Merge a hydrated canvass_stops snapshot into local state.
 *
 * Hydration used to REPLACE local stops with the snapshot, which silently
 * dropped (and, via the persist effect's prev-vs-curr diff, remotely DELETED)
 * any stop created locally after the fetch began but not in the snapshot --
 * e.g. a voice memo applied right after app open, while the slow db_records
 * fetch was still in flight. Same rule as leads: remote is authoritative on
 * conflicts, local-only stops are preserved (the persist effect re-upserts them).
 * When both sides have the stop, the newer `updatedAt` wins so an edit made
 * during the fetch is not rolled back.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function mergeHydratedStops(local: CanvassStop[], remote: CanvassStop[]): CanvassStop[] {
  const localById = new Map(local.map((s) => [s.id, s]));
  const remoteIds = new Set(remote.map((s) => s.id));
  const merged = remote.map((r) => {
    const l = localById.get(r.id);
    return l && (l.updatedAt ?? "") > (r.updatedAt ?? "") ? l : r;
  });
  return [...merged, ...local.filter((s) => !remoteIds.has(s.id))];
}

// eslint-disable-next-line react-refresh/only-export-components
export function reducer(state: CRMState, action: Action): CRMState {
  const now = new Date().toISOString();

  switch (action.type) {
    // ----- Leads -----
    case "ADD_LEAD":
      return {
        ...state,
        leads: [
          ...state.leads,
          { ...action.lead, id: action.id ?? generateId(), activities: [], followUps: [], createdAt: now, updatedAt: now },
        ],
      };

    case "UPDATE_LEAD":
      return {
        ...state,
        leads: state.leads.map((l) =>
          l.id === action.id ? { ...l, ...action.updates, updatedAt: now } : l
        ),
      };

    case "MOVE_STAGE": {
      return {
        ...state,
        leads: state.leads.map((l) => {
          if (l.id !== action.id) return l;
          const activity: Activity = {
            id: generateId(),
            type: "stage_change",
            text: `Moved from ${l.stage} to ${action.stage}`,
            timestamp: now,
          };
          return { ...l, stage: action.stage, activities: [activity, ...l.activities], updatedAt: now };
        }),
      };
    }

    case "DELETE_LEAD":
      return { ...state, leads: state.leads.filter((l) => l.id !== action.id) };

    case "ADD_ACTIVITY":
      return {
        ...state,
        leads: state.leads.map((l) => {
          if (l.id !== action.leadId) return l;
          const activity: Activity = { id: generateId(), ...action.activity, timestamp: now };
          return { ...l, activities: [activity, ...l.activities], lastContact: now, updatedAt: now };
        }),
      };

    case "ADD_FOLLOW_UP":
      return {
        ...state,
        leads: state.leads.map((l) => {
          if (l.id !== action.leadId) return l;
          const fu: FollowUp = { ...action.followUp, id: generateId(), createdAt: now };
          return { ...l, followUps: [fu, ...l.followUps], followUpDate: fu.date, updatedAt: now };
        }),
      };

    case "COMPLETE_FOLLOW_UP":
      return {
        ...state,
        leads: state.leads.map((l) => {
          if (l.id !== action.leadId) return l;
          const followUps = l.followUps.map((fu) =>
            fu.id === action.followUpId ? { ...fu, completed: true } : fu
          );
          const nextOpen = followUps.find((fu) => !fu.completed);
          return { ...l, followUps, followUpDate: nextOpen?.date ?? "", updatedAt: now };
        }),
      };

    case "IMPORT_LEADS":
      return { ...state, leads: action.leads };

    // ----- Canvass -----
    case "ADD_STOP": {
      // BUSINESS RULE: dedupe GPS-bounce / rapid double-taps — if a stop
      // already exists on the same date within 50 ft, skip the add.
      // Cross-date duplicates are allowed (revisit on a different day).
      if (action.stop.lat !== undefined && action.stop.lng !== undefined) {
        const dup = state.canvassStops.find(
          (s) =>
            s.date === action.stop.date &&
            s.lat !== undefined &&
            s.lng !== undefined &&
            haversine(s.lat, s.lng, action.stop.lat!, action.stop.lng!) <= DEDUP_RADIUS_MI,
        );
        if (dup) {
          console.info("[canvass] dedup skipped — near-identical stop already on", action.stop.date);
          return state;
        }
      }
      const stop: CanvassStop = {
        ...action.stop,
        id: action.id ?? generateId(),
        notesLog: [],
        history: [{ status: action.stop.status, timestamp: now }],
        convertedLeadId: "",
        createdAt: now,
        updatedAt: now,
      };
      return { ...state, canvassStops: [...state.canvassStops, stop] };
    }

    case "UPDATE_STOP":
      return {
        ...state,
        canvassStops: state.canvassStops.map((s) =>
          s.id === action.id ? { ...s, ...action.updates, updatedAt: now } : s
        ),
      };

    case "UPDATE_STOP_STATUS": {
      const today = localTodayStr();
      const stop = state.canvassStops.find((s) => s.id === action.id);
      const autoFuType: FollowUpType | null =
        action.status === "come_back" ? "call" :
        action.status === "dmu_unavailable" ? "call" :
        action.status === "dropped_folder" ? "email" :
        null;
      const autoFuDelay = action.status === "dropped_folder" ? 3 : 1;
      const newAutoFu: AccountFollowUp | null =
        autoFuType && stop?.fromDbId &&
        !hasPendingFollowUp(state.followUps, stop.fromDbId, stop.id, autoFuType)
          ? {
              id: generateId(),
              dbRecordId: stop.fromDbId,
              canvassStopId: stop.id,
              type: autoFuType,
              date: addDays(today, autoFuDelay),
              note: "",
              completed: false,
              createdAt: now,
              updatedAt: now,
            }
          : null;
      return {
        ...state,
        canvassStops: state.canvassStops.map((s) => {
          if (s.id !== action.id) return s;
          const histEntry = { status: action.status, timestamp: now };
          const noteEntry: typeof s.notesLog[0] | null = action.note
            ? { id: generateId(), text: action.note, timestamp: now, system: true }
            : null;
          return {
            ...s,
            status: action.status,
            history: [histEntry, ...s.history],
            notesLog: noteEntry ? [noteEntry, ...s.notesLog] : s.notesLog,
            updatedAt: now,
          };
        }),
        followUps: newAutoFu ? [...state.followUps, newAutoFu] : state.followUps,
      };
    }

    case "REORDER_STOPS":
      return {
        ...state,
        canvassStops: action.ids.map((id, i) => {
          const s = state.canvassStops.find((x) => x.id === id);
          return s ? { ...s, priority: i } : null;
        }).filter((s): s is NonNullable<typeof s> => s !== null)
          .concat(state.canvassStops.filter((s) => !action.ids.includes(s.id))),
      };

    case "DELETE_STOP":
      return { ...state, canvassStops: state.canvassStops.filter((s) => s.id !== action.id) };

    case "DELETE_STOPS_BULK": {
      const rm = new Set(action.ids);
      return { ...state, canvassStops: state.canvassStops.filter((s) => !rm.has(s.id)) };
    }

    case "ADD_STOP_NOTE":
      return {
        ...state,
        canvassStops: state.canvassStops.map((s) => {
          if (s.id !== action.stopId) return s;
          const note = { id: generateId(), text: action.text, timestamp: now };
          return { ...s, notesLog: [note, ...s.notesLog], updatedAt: now };
        }),
      };

    case "CONVERT_STOP_TO_LEAD": {
      const leadId = generateId();
      const newLead: ProspectLead = {
        ...action.lead,
        id: leadId,
        activities: [{ id: generateId(), type: "note", text: "Converted from canvass stop", timestamp: now }],
        followUps: [],
        createdAt: now,
        updatedAt: now,
      };
      const convertStop = state.canvassStops.find((s) => s.id === action.stopId);
      const userPickedFollowUp = action.lead.followUpDate?.trim() || "";
      const convertAutoFu: AccountFollowUp | null = convertStop?.fromDbId
        ? {
            id: generateId(),
            dbRecordId: convertStop.fromDbId,
            leadId,
            canvassStopId: convertStop.id,
            type: "call",
            date: userPickedFollowUp || addDays(localTodayStr(), 2),
            note: userPickedFollowUp
              ? "Converted from canvass — follow-up scheduled"
              : "Converted from canvass — initial check-in",
            completed: false,
            createdAt: now,
            updatedAt: now,
          }
        : null;
      return {
        ...state,
        leads: [...state.leads, newLead],
        canvassStops: state.canvassStops.map((s) =>
          s.id === action.stopId
            ? { ...s, status: "converted" as const, convertedLeadId: leadId, updatedAt: now }
            : s
        ),
        followUps: convertAutoFu ? [...state.followUps, convertAutoFu] : state.followUps,
      };
    }

    case "IMPORT_STOPS":
      return { ...state, canvassStops: action.stops };

    // ----- Database -----
    case "ADD_DB_RECORDS": {
      // BUSINESS RULE: ID-dedup at the reducer prevents duplicate Place IDs from
      // accumulating when overlapping imports (e.g. two Demo Builder exports that
      // share records) hit ADD_DB_RECORDS without going through processOutscraperRows.
      const existingIds = new Set(state.dbRecords.map((r) => r.id));
      const net = action.records.filter((r) => !existingIds.has(r.id));
      return {
        ...state,
        dbRecords: [...state.dbRecords, ...net],
        dirtyDbIds: action.pristine ? state.dirtyDbIds : markDirty(state, net.map((r) => r.id)),
      };
    }

    case "RELEASE_DB_RECORDS": {
      const rm = new Set(action.ids);
      const present = state.dbRecords.filter((r) => rm.has(r.id)).map((r) => r.id);
      if (present.length === 0) return state;
      return {
        ...state,
        dbRecords: state.dbRecords.filter((r) => !rm.has(r.id)),
        evictedDbIds: markEvicted(state, present),
      };
    }

    case "DB_WRITES_FLUSHED": {
      if (action.dirty.length === 0 && action.evicted.length === 0) return state;
      const dirtyDbIds = new Set(state.dirtyDbIds);
      for (const id of action.dirty) dirtyDbIds.delete(id);
      const evictedDbIds = new Set(state.evictedDbIds);
      for (const id of action.evicted) evictedDbIds.delete(id);
      return { ...state, dirtyDbIds, evictedDbIds };
    }

    case "UPDATE_DB_RECORD": {
      const updatedRecords = state.dbRecords.map((r) =>
        r.id === action.id ? { ...r, ...action.updates, updatedAt: now } : r
      );
      const updated = updatedRecords.find((r) => r.id === action.id);
      if (!updated) return state;
      return { ...state, dbRecords: updatedRecords, dirtyDbIds: markDirty(state, [action.id]) };
    }

    case "TOGGLE_DB_INACTIVE":
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) =>
          r.id === action.id ? { ...r, inactive: action.inactive, updatedAt: now } : r
        ),
        canvassStops: action.inactive
          ? state.canvassStops.filter((s) => s.fromDbId !== action.id)
          : state.canvassStops,
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => r.id === action.id).map((r) => r.id)),
      };

    case "DELETE_DB_RECORDS":
      return { ...state, dbRecords: state.dbRecords.filter((r) => !action.ids.includes(r.id)) };

    case "BULK_UPDATE_DB_STATUS": {
      const ids = new Set(action.ids);
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) =>
          ids.has(r.id) ? { ...r, status: action.status, updatedAt: now } : r
        ),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => ids.has(r.id)).map((r) => r.id)),
      };
    }

    case "APPLY_RERANK": {
      // Hybrid ranking commit. Writes ONLY metadata.rank* — spread the
      // existing metadata so rv_/sos_/abc_ signals are preserved — and never
      // touches score/priority/status/notes (the legacy channel stays intact).
      const byId = new Map(action.ranks.map((x) => [x.id, x]));
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) => {
          const rank = byId.get(r.id);
          if (!rank) return r;
          return {
            ...r,
            metadata: {
              ...r.metadata,
              rankScore: rank.rankScore,
              rankBand: rank.rankBand,
              rankVersion: rank.rankVersion,
            },
            updatedAt: now,
          };
        }),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => byId.has(r.id)).map((r) => r.id)),
      };
    }

    case "BACKFILL_METADATA": {
      // Metadata-only enrichment backfill. Spread-merges ONLY the
      // enrichment-key patch (rv_/sos_/abc_/enriched_*, built upstream) so all
      // other metadata (grp, rank*, social) is preserved — and never touches any
      // top-level field (status/notes/verified*/score/priority).
      const patchById = new Map(action.patches.map((p) => [p.id, p.patch]));
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) => {
          const patch = patchById.get(r.id);
          if (!patch) return r;
          return {
            ...r,
            metadata: { ...r.metadata, ...patch } as RecordMetadata,
            updatedAt: now,
          };
        }),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => patchById.has(r.id)).map((r) => r.id)),
      };
    }

    case "BULK_ASSIGN_DAY": {
      const ids = new Set(action.ids);
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) =>
          ids.has(r.id) ? { ...r, dayAssigned: action.day, updatedAt: now } : r
        ),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => ids.has(r.id)).map((r) => r.id)),
      };
    }

    case "BULK_SET_GROUP": {
      const ids = new Set(action.ids);
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) =>
          ids.has(r.id)
            ? { ...r, metadata: { ...r.metadata, grp: action.group || undefined }, updatedAt: now }
            : r
        ),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => ids.has(r.id)).map((r) => r.id)),
      };
    }

    case "REASSIGN_AREAS_FROM_ADDRESS": {
      const updates: { id: string; area: string }[] = [];
      for (const r of state.dbRecords) {
        let city = r.city || "";
        let st = "";
        if (!city) {
          const m = (r.address || "").match(/,\s*([^,]+),\s*([A-Z]{2})\s+\d/);
          if (m) { city = m[1].trim(); st = m[2]; }
        }
        if (!city) continue;
        if (!st) {
          const m2 = (r.address || "").match(/,\s*([A-Z]{2})\s+\d/);
          if (m2) st = m2[1];
        }
        const area = st ? `${city}, ${st}` : city;
        if (r.area !== area) updates.push({ id: r.id, area });
      }
      if (updates.length === 0) return state;
      const areaMap = new Map(updates.map((u) => [u.id, u.area]));
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) => {
          const newArea = areaMap.get(r.id);
          return newArea ? { ...r, area: newArea, updatedAt: now } : r;
        }),
        dirtyDbIds: markDirty(state, areaMap.keys()),
      };
    }

    case "DB_TO_CANVASS": {
      const todayStr = localTodayStr();
      const alreadyOnDate = new Set(
        state.canvassStops
          .filter((s) => s.date === action.date && s.fromDbId)
          .map((s) => s.fromDbId),
      );
      const dedupedIds = action.ids.filter((id) => !alreadyOnDate.has(id));
      const newStops = dedupedIds
        .map((id) => state.dbRecords.find((r) => r.id === id))
        .filter((r) => r && !(r.cooldownDate && r.cooldownDate > todayStr))
        .map((r, i) => ({
          id: generateId(),
          name: r!.businessName,
          address: r!.address,
          city: r!.city,
          state: "",
          zip: r!.zip,
          lat: r!.lat,
          lng: r!.lng,
          phone: r!.verifiedPhone || r!.scrapedPhone,
          email: r!.verifiedEmail || r!.scrapedEmail,
          website: r!.website,
          status: "not_visited" as const,
          date: action.date,
          priority: i,
          notes: r!.notes,
          notesLog: [],
          history: [{ status: "not_visited" as const, timestamp: now }],
          followUpDate: "",
          fromDbId: r!.id,
          convertedLeadId: "",
          createdAt: now,
          updatedAt: now,
        }));
      const dedupedSet = new Set(dedupedIds);
      const dbRecords = state.dbRecords.map((r) =>
        dedupedSet.has(r.id) ? { ...r, status: "in_canvass" as const, updatedAt: now } : r
      );
      return {
        ...state,
        canvassStops: [...state.canvassStops, ...newStops],
        dbRecords,
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => dedupedSet.has(r.id)).map((r) => r.id)),
      };
    }

    case "BATCH_UPDATE_DB_COORDS": {
      const coordMap = new Map(action.updates.map((u) => [u.id, u]));
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) => {
          const u = coordMap.get(r.id);
          return u ? { ...r, lat: u.lat, lng: u.lng, updatedAt: now } : r;
        }),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => coordMap.has(r.id)).map((r) => r.id)),
      };
    }

    case "IMPORT_DB_RECORDS":
      // Whole-array replace: every imported row is dirty (matches the original
      // full upsert); rows that vanish are deleted via the ref diff.
      return { ...state, dbRecords: action.records, dirtyDbIds: markDirty(state, action.records.map((r) => r.id)) };

    // ----- Day Logs -----
    case "ADD_DAY_LOG":
      return {
        ...state,
        dayLogs: [{ ...action.log, id: generateId(), createdAt: now }, ...state.dayLogs],
      };

    // ----- Blocklist -----
    case "ADD_TO_BLOCKLIST":
      return {
        ...state,
        blocklist: [...new Set([...state.blocklist, ...action.names.map((n) => n.toLowerCase())])],
      };

    case "REMOVE_FROM_BLOCKLIST":
      return {
        ...state,
        blocklist: state.blocklist.filter((n) => n !== action.name.toLowerCase()),
      };

    // ----- Lists -----
    case "UPSERT_LIST": {
      const exists = state.lists.some((l) => l.id === action.row.id);
      const lists = exists
        ? state.lists.map((l) => (l.id === action.row.id ? action.row : l))
        : [...state.lists, action.row];
      return { ...state, lists };
    }

    case "DELETE_LIST": {
      const lists = state.lists.filter((l) => l.id !== action.id);
      const nextActiveId = state.activeListId === action.id ? null : state.activeListId;
      // Strip the deleted list id from every record's listIds
      const touched = state.dbRecords.filter((r) => r.listIds?.includes(action.id)).map((r) => r.id);
      const dbRecords = state.dbRecords.map((r) =>
        r.listIds?.includes(action.id)
          ? { ...r, listIds: r.listIds.filter((lid) => lid !== action.id) }
          : r
      );
      return { ...state, lists, activeListId: nextActiveId, dbRecords, dirtyDbIds: markDirty(state, touched) };
    }

    case "SET_ACTIVE_LIST":
      return { ...state, activeListId: action.id };

    case "SET_RECORD_LIST_IDS":
      return {
        ...state,
        dbRecords: state.dbRecords.map((r) =>
          r.id === action.recordId ? { ...r, listIds: action.listIds } : r
        ),
        dirtyDbIds: markDirty(state, state.dbRecords.filter((r) => r.id === action.recordId).map((r) => r.id)),
      };

    // ----- Account follow-up pipeline -----
    case "ADD_ACCOUNT_FOLLOW_UP": {
      const fu: AccountFollowUp = {
        ...action.followUp,
        id: generateId(),
        createdAt: now,
        updatedAt: now,
      };
      return { ...state, followUps: [...state.followUps, fu] };
    }

    case "COMPLETE_ACCOUNT_FOLLOW_UP":
      return {
        ...state,
        followUps: state.followUps.map((fu) =>
          fu.id === action.id
            ? { ...fu, completed: true, completedAt: now, updatedAt: now }
            : fu
        ),
      };

    case "RESCHEDULE_ACCOUNT_FOLLOW_UP":
      return {
        ...state,
        followUps: state.followUps.map((fu) =>
          fu.id === action.id ? { ...fu, date: action.date, updatedAt: now } : fu
        ),
      };

    case "DELETE_ACCOUNT_FOLLOW_UP":
      return { ...state, followUps: state.followUps.filter((fu) => fu.id !== action.id) };

    case "STAMP_AGING_WARNED":
      return {
        ...state,
        followUps: state.followUps.map((fu) =>
          fu.id === action.id
            ? { ...fu, agingWarnedAt: now, updatedAt: now }
            : fu
        ),
      };

    case "UPDATE_FOLLOW_UP_NOTE":
      return {
        ...state,
        followUps: state.followUps.map((fu) =>
          fu.id === action.id
            ? { ...fu, note: fu.note ? `${fu.note}\n${action.note}` : action.note, updatedAt: now }
            : fu
        ),
      };

    case "CHANGE_ACCOUNT_FOLLOW_UP_TYPE":
      return {
        ...state,
        followUps: state.followUps.map((fu) =>
          fu.id === action.id ? { ...fu, type: action.followUpType, updatedAt: now } : fu
        ),
      };

    // ----- Snapshot restore -----
    case "RESTORE_SNAPSHOT":
      return {
        ...action.data,
        lists: state.lists,
        activeListId: state.activeListId,
        followUps: state.followUps,
        dirtyDbIds: markDirty(state, action.data.dbRecords.map((r) => r.id)),
        evictedDbIds: state.evictedDbIds,
      };

    // ----- Demote lead to canvass -----
    case "DEMOTE_LEAD_TO_CANVASS": {
      const lead = state.leads.find((l) => l.id === action.leadId);
      const stop: CanvassStop = {
        ...action.stop,
        id: generateId(),
        notesLog: lead
          ? [{ id: generateId(), text: `Demoted from lead: ${lead.name} (was ${lead.stage})`, timestamp: now, system: true }]
          : [],
        history: [{ status: action.stop.status, timestamp: now }],
        convertedLeadId: "",
        createdAt: now,
        updatedAt: now,
      };
      return {
        ...state,
        leads: state.leads.filter((l) => l.id !== action.leadId),
        canvassStops: [...state.canvassStops, stop],
      };
    }

    // ----- Supabase hydration -----
    case "HYDRATE": {
      // Merge strategy for leads: Supabase is authoritative on conflicts,
      // but preserve any local-only entries that failed to sync.
      // This prevents data loss when a lead upsert fails and the app restarts.
      let hydratedLeads = state.leads;
      if (action.data.leads) {
        const supaIds = new Set(action.data.leads.map((l) => l.id));
        const localOnly = state.leads.filter((l) => !supaIds.has(l.id));
        hydratedLeads = [...action.data.leads, ...localOnly];
      }
      // db_records: Supabase replaces local wholesale. Nothing is dirty
      // afterwards (the server just told us what it has), and any local row
      // the fetch did NOT return is EVICTED, not deleted — on a "working"
      // hydrate that is every cached row outside the working set, and even
      // on a "full" hydrate a hydration must never drive a remote delete.
      let dirtyDbIds = state.dirtyDbIds;
      let evictedDbIds = state.evictedDbIds;
      if (action.data.dbRecords) {
        const nextIds = new Set(action.data.dbRecords.map((r) => r.id));
        dirtyDbIds = new Set();
        evictedDbIds = markEvicted(state, state.dbRecords.filter((r) => !nextIds.has(r.id)).map((r) => r.id));
      }
      return {
        leads: hydratedLeads,
        canvassStops: action.data.canvassStops
          ? mergeHydratedStops(state.canvassStops, action.data.canvassStops)
          : state.canvassStops,
        dbRecords: action.data.dbRecords ?? state.dbRecords,
        dayLogs: action.data.dayLogs ?? state.dayLogs,
        blocklist: action.data.blocklist ?? state.blocklist,
        lists: action.data.lists ?? state.lists,
        activeListId: state.activeListId,
        followUps: action.data.followUps ?? state.followUps,
        dirtyDbIds,
        evictedDbIds,
      };
    }

    // ----- Reset -----
    case "RESET_ALL":
      return { leads: [], canvassStops: [], dbRecords: [], dayLogs: [], blocklist: [], lists: [], activeListId: null, followUps: [], dirtyDbIds: new Set(), evictedDbIds: new Set() };

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface ProspectContextValue extends CRMState {
  dispatch: React.Dispatch<Action>;
  hydrated: boolean;
  /** Which db_records hydration this provider runs: field = "working", desk = "full". */
  hydrationScope: HydrationScope;
  upsertList: (row: ListRow) => Promise<void>;
  deleteList: (id: string) => Promise<void>;
  setActiveList: (id: string | null) => void;
  setRecordLists: (recordId: string, listId: string, mode?: "add" | "remove") => Promise<void>;
}

const ProspectContext = createContext<ProspectContextValue | null>(null);

export function ProspectProvider({
  children,
  hydrationScope = "full",
}: {
  children: ReactNode;
  /** Supplied from the surface registry by App.tsx; defaults to "full" (whole-corpus behaviour). */
  hydrationScope?: HydrationScope;
}) {
  const [state, dispatch] = useReducer(reducer, null, loadInitialState);
  const [hydrated, setHydrated] = useState(!isSupabaseEnabled());
  const hydratedRef = useRef(false);
  const prevLeadIdsRef = useRef(new Set(state.leads.map((l) => l.id)));
  const prevCanvassIdsRef = useRef(new Set(state.canvassStops.map((s) => s.id)));
  const prevDbRecordIdsRef = useRef(new Set(state.dbRecords.map((r) => r.id)));
  const prevDayLogIdsRef = useRef(new Set(state.dayLogs.map((l) => l.id)));
  const prevBlocklistRef = useRef(new Set(state.blocklist));
  const prevFollowUpIdsRef = useRef(new Set(state.followUps.map((fu) => fu.id)));

  // --- Load from Supabase on mount (replaces localStorage if available) ---
  //
  // Each table's fetch is settled independently (Promise.allSettled, not
  // Promise.all): db.*.fetchAll() now throws FetchAllError on a page-level
  // fetch failure instead of returning null (see supabase.ts). Promise.all
  // would reject the WHOLE batch the instant any single table's fetch threw,
  // discarding the other six tables' successfully-fetched data even though
  // nothing was wrong with them — a strictly worse failure mode than the
  // original 1925 -> 999 erosion this file's other safeguards exist to
  // prevent. allSettled isolates each table: a failed table just keeps
  // whatever was already in local state (localStorage), exactly like the
  // pre-existing `if (rows && rows.length > 0)` guard already does for a
  // null/empty result — it never gets treated as "table is now empty" and
  // can't feed a delete-sweep in the per-table persist effects below.
  useEffect(() => {
    if (!isSupabaseEnabled()) return;
    (async () => {
      try {
        // the field surface hydrates only the working subset of
        // db_records; desk keeps the full corpus.
        const today = localTodayStr();
        const dbFetch = hydrationScope === "working"
          ? db.dbRecords.fetchWorkingSet({
              fromDate: addDays(today, -WORKING_SET_STOP_WINDOW.pastDays),
              toDate: addDays(today, WORKING_SET_STOP_WINDOW.futureDays),
              // Locally-held stops (possibly not yet synced) whose records
              // must ride along too.
              stopIds: state.canvassStops.map((s) => s.fromDbId).filter((id): id is string => !!id),
            })
          : db.dbRecords.fetchAll();
        const [leadsRes, canvassRes, dbRes, dayLogsRes, blocklistRes, listsRes, followUpsRes] = await Promise.allSettled([
          db.leads.fetchAll(),
          db.canvass.fetchAll(),
          dbFetch,
          db.dayLogs.fetchAll(),
          db.blocklist.fetchAll(),
          db.lists.fetchAll(),
          db.followUps.fetchAll(),
        ]);

        // Per-table failures are logged to console WITH table names (for
        // debugging) but surfaced to the USER as one deduplicated, generic
        // toast with no internal identifiers — table names/row counts/error
        // codes are implementation detail the rep can't act on, and firing
        // up to 7 separate toasts for one hydration pass would just be
        // spam. `notifySyncError` fans out to `onSyncError` listeners
        // (wired to a toast in useOfflineSync); it's used here rather than
        // `useToast()` directly because ProspectProvider is deliberately
        // mounted OUTSIDE ToastProvider (see App.tsx) so `useToast()` isn't
        // reachable from this component.
        let anyFailed = false;
        const logIfFailed = (label: string, res: PromiseSettledResult<unknown>) => {
          if (res.status === "rejected") {
            anyFailed = true;
            console.error(`[supabase] hydration: ${label} fetch failed, keeping local data for this table:`, res.reason);
          }
        };
        logIfFailed("leads", leadsRes);
        logIfFailed("canvass", canvassRes);
        logIfFailed("dbRecords", dbRes);
        logIfFailed("dayLogs", dayLogsRes);
        logIfFailed("blocklist", blocklistRes);
        logIfFailed("lists", listsRes);
        logIfFailed("followUps", followUpsRes);
        if (anyFailed) {
          notifySyncError("Some cloud data couldn't be refreshed — showing saved device data");
        }

        const data: HydrateData = {};
        if (leadsRes.status === "fulfilled" && leadsRes.value && leadsRes.value.length > 0) data.leads = leadsRes.value.map(rowToLead);
        if (canvassRes.status === "fulfilled" && canvassRes.value && canvassRes.value.length > 0) data.canvassStops = canvassRes.value.map(rowToCanvass);
        // "working": a fulfilled fetch REPLACES the cached set even when it
        // is empty — an empty working set is a real answer, and the whole
        // point is to trim a previously cached full corpus off the phone.
        // "full" keeps the historical >0 guard (see erosion notes above).
        if (dbRes.status === "fulfilled" && dbRes.value && (hydrationScope === "working" || dbRes.value.length > 0)) {
          data.dbRecords = dbRes.value.map(rowToDbRecord);
        }
        if (dayLogsRes.status === "fulfilled" && dayLogsRes.value && dayLogsRes.value.length > 0) data.dayLogs = dayLogsRes.value.map(rowToDayLog);
        if (blocklistRes.status === "fulfilled" && blocklistRes.value && blocklistRes.value.length > 0) data.blocklist = blocklistRes.value;
        if (listsRes.status === "fulfilled" && listsRes.value) data.lists = listsRes.value.map(rowToListRow);
        if (followUpsRes.status === "fulfilled" && followUpsRes.value) data.followUps = followUpsRes.value;
        if (Object.keys(data).length > 0) {
          dispatch({ type: "HYDRATE", data });
        }
      } catch (e) {
        console.warn("[supabase] Hydration failed, using localStorage:", e);
      } finally {
        hydratedRef.current = true;
        setHydrated(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Persist leads ---
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.leads, state.leads);
    if (!isSupabaseEnabled()) return;
    const currIds = new Set(state.leads.map((l) => l.id));
    // RESET_ALL wipes the array locally but prevRef still holds all old IDs.
    // Skipping remote deletes here prevents "Reset all data" from nuking
    // field data in Supabase.
    if (currIds.size === 0 && prevLeadIdsRef.current.size > 0) {
      prevLeadIdsRef.current = currIds;
      return;
    }
    const deleted = [...prevLeadIdsRef.current].filter((id) => !currIds.has(id));
    if (deleted.length) db.leads.delete(deleted);
    if (state.leads.length) db.leads.upsert(state.leads);
    prevLeadIdsRef.current = currIds;
  }, [state.leads]);

  // --- Persist canvass stops ---
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.canvass, state.canvassStops);
    if (!isSupabaseEnabled()) return;
    const currIds = new Set(state.canvassStops.map((s) => s.id));
    if (currIds.size === 0 && prevCanvassIdsRef.current.size > 0) {
      prevCanvassIdsRef.current = currIds;
      return;
    }
    const deleted = [...prevCanvassIdsRef.current].filter((id) => !currIds.has(id));
    if (deleted.length) db.canvass.delete(deleted);
    if (state.canvassStops.length) db.canvass.upsert(state.canvassStops);
    prevCanvassIdsRef.current = currIds;
  }, [state.canvassStops]);

  // --- Persist DB records (dirty-only) ---
  // Upserts ONLY the rows the reducer marked dirty (never the whole array),
  // deletes ids that vanished from local state EXCEPT evicted ones (working-
  // set trims / released pulls), keeps the 25% safety brake, then clears the
  // ledger via DB_WRITES_FLUSHED. The flush dispatch does not change
  // `state.dbRecords`, so it cannot re-trigger this effect.
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.dbRecords, state.dbRecords);
    if (!isSupabaseEnabled()) return;
    const plan = planDbRecordPersist({
      records: state.dbRecords,
      dirtyIds: state.dirtyDbIds,
      evictedIds: state.evictedDbIds,
      prevIds: prevDbRecordIdsRef.current,
    });
    prevDbRecordIdsRef.current = plan.nextPrevIds;
    if (plan.resetSkipped) return;
    if (plan.brakeTripped) {
      console.warn(`[supabase] skipping db_records delete sweep — safety brake tripped`);
    }
    if (plan.delete.length) db.dbRecords.delete(plan.delete);
    if (plan.upsert.length) db.dbRecords.upsert(plan.upsert);
    const flushedDirty = plan.upsert.map((r) => r.id);
    const flushedEvicted = [...state.evictedDbIds];
    if (flushedDirty.length || flushedEvicted.length) {
      dispatch({ type: "DB_WRITES_FLUSHED", dirty: flushedDirty, evicted: flushedEvicted });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.dbRecords]);

  // --- Persist day logs ---
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.dayLogs, state.dayLogs);
    if (!isSupabaseEnabled()) return;
    const currIds = new Set(state.dayLogs.map((l) => l.id));
    if (currIds.size === 0 && prevDayLogIdsRef.current.size > 0) {
      prevDayLogIdsRef.current = currIds;
      return;
    }
    const deleted = [...prevDayLogIdsRef.current].filter((id) => !currIds.has(id));
    if (deleted.length) db.dayLogs.delete(deleted);
    if (state.dayLogs.length) db.dayLogs.upsert(state.dayLogs);
    prevDayLogIdsRef.current = currIds;
  }, [state.dayLogs]);

  // --- Persist blocklist ---
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.blocklist, state.blocklist);
    if (!isSupabaseEnabled()) return;
    const currSet = new Set(state.blocklist);
    if (currSet.size === 0 && prevBlocklistRef.current.size > 0) {
      prevBlocklistRef.current = currSet;
      return;
    }
    const deleted = [...prevBlocklistRef.current].filter((n) => !currSet.has(n));
    const added = state.blocklist.filter((n) => !prevBlocklistRef.current.has(n));
    if (deleted.length) db.blocklist.delete(deleted);
    if (added.length) db.blocklist.upsert(added);
    prevBlocklistRef.current = currSet;
  }, [state.blocklist]);

  // --- Persist follow-ups ---
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.followUps, state.followUps);
    if (!isSupabaseEnabled()) return;
    const currIds = new Set(state.followUps.map((fu) => fu.id));
    if (currIds.size === 0 && prevFollowUpIdsRef.current.size > 0) {
      prevFollowUpIdsRef.current = currIds;
      return;
    }
    const deleted = [...prevFollowUpIdsRef.current].filter((id) => !currIds.has(id));
    if (deleted.length) db.followUps.delete(deleted);
    if (state.followUps.length) db.followUps.upsert(state.followUps);
    prevFollowUpIdsRef.current = currIds;
  }, [state.followUps]);

  // --- List action helpers ---
  const upsertList = useCallback(async (row: ListRow) => {
    dispatch({ type: "UPSERT_LIST", row });
    if (isSupabaseEnabled()) {
      await db.lists.upsert({
        id: row.id,
        name: row.name,
        created_at: row.createdAt,
        updated_at: row.updatedAt,
      });
    }
  }, []);

  const deleteList = useCallback(async (id: string) => {
    dispatch({ type: "DELETE_LIST", id });
    if (isSupabaseEnabled()) {
      await db.lists.delete(id);
    }
  }, []);

  const setActiveList = useCallback((id: string | null) => {
    dispatch({ type: "SET_ACTIVE_LIST", id });
  }, []);

  const setRecordLists = useCallback(async (recordId: string, listId: string, mode: "add" | "remove" = "add") => {
    // Read current listIds for this record from the current state (closure captures state ref)
    const record = state.dbRecords.find((r) => r.id === recordId);
    const current = record?.listIds ? [...record.listIds] : [];
    const next = mode === "add"
      ? current.includes(listId) ? current : [...current, listId]
      : current.filter((id) => id !== listId);
    dispatch({ type: "SET_RECORD_LIST_IDS", recordId, listIds: next });
    if (isSupabaseEnabled()) {
      await db.lists.updateRecordListIds(recordId, next);
    }
  }, [state.dbRecords]);

  return (
    <ProspectContext.Provider value={{ ...state, dispatch, hydrated, hydrationScope, upsertList, deleteList, setActiveList, setRecordLists }}>
      {children}
    </ProspectContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useProspects() {
  const ctx = useContext(ProspectContext);
  if (!ctx) throw new Error("useProspects must be used within ProspectProvider");
  return ctx;
}

export type { ListRow };
