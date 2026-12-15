/**
 * Snapshot management — save/restore point-in-time backups of CRM data.
 * Max 5 snapshots in localStorage.
 */

import { useCallback } from "react";
import { loadFromStorage, saveToStorage } from "../lib/storage";
import type { ProspectLead, CanvassStop, DbRecord, DayLog } from "../types/prospect";

const LS_KEY = "bb-snapshots";
const MAX_SNAPSHOTS = 5;

export interface Snapshot {
  ts: string;
  label: string;
  counts: { leads: number; canvass: number; dbRecords: number; dayLogs: number };
  data: {
    leads: ProspectLead[];
    canvassStops: CanvassStop[];
    dbRecords: DbRecord[];
    dayLogs: DayLog[];
    blocklist: string[];
  };
}

function loadSnapshots(): Snapshot[] {
  return loadFromStorage<Snapshot[]>(LS_KEY, []);
}

function persistSnapshots(snaps: Snapshot[]): void {
  saveToStorage(LS_KEY, snaps.slice(0, MAX_SNAPSHOTS));
}

export function useSnapshots() {
  const getSnapshots = useCallback((): Snapshot[] => {
    return loadSnapshots();
  }, []);

  const takeSnapshot = useCallback(
    (
      label: string,
      data: {
        leads: ProspectLead[];
        canvassStops: CanvassStop[];
        dbRecords: DbRecord[];
        dayLogs: DayLog[];
        blocklist: string[];
      },
    ): void => {
      const snap: Snapshot = {
        ts: new Date().toISOString(),
        label,
        counts: {
          leads: data.leads.length,
          canvass: data.canvassStops.length,
          dbRecords: data.dbRecords.length,
          dayLogs: data.dayLogs.length,
        },
        data,
      };
      const existing = loadSnapshots();
      persistSnapshots([snap, ...existing]);
    },
    [],
  );

  const deleteSnapshot = useCallback((index: number): void => {
    const snaps = loadSnapshots();
    snaps.splice(index, 1);
    persistSnapshots(snaps);
  }, []);

  return { getSnapshots, takeSnapshot, deleteSnapshot };
}
