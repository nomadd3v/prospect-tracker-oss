/**
 * Per-table Supabase realtime sync hook.
 * Subscribes to all CRM tables, dispatches updates to stores.
 * Echo suppression prevents re-processing our own writes.
 */

import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  getSupabase, isSupabaseEnabled, subscribeToTable,
  rowToLead, rowToCanvass, rowToDbRecord, rowToDayLog,
  type LeadRow, type CanvassRow, type DbRecordRow, type DayLogRow,
} from "../lib/supabase";
import { useToast } from "../components/ui/Toast";

type SyncStatus = "idle" | "connected" | "error" | "disabled";

const TABLES = ["leads", "canvass_stops", "db_records", "day_logs", "blocklist"] as const;
const RECONNECT_DELAYS_MS = [1000, 3000, 8000] as const;
const MAX_RECONNECT_ATTEMPTS = RECONNECT_DELAYS_MS.length;

export interface RealtimeEvent {
  table: string;
  eventType: "INSERT" | "UPDATE" | "DELETE";
  row: Record<string, unknown>;
}

// Echo suppression: track recently-written record IDs to skip own realtime events
const recentWrites = new Set<string>();
const ECHO_TTL = 3000;

export function markAsOwnWrite(id: string) {
  recentWrites.add(id);
  setTimeout(() => recentWrites.delete(id), ECHO_TTL);
}

export function useSupabaseSync(onEvent?: (event: RealtimeEvent) => void) {
  const [status, setStatus] = useState<SyncStatus>(isSupabaseEnabled() ? "idle" : "disabled");
  const channelsRef = useRef<RealtimeChannel[]>([]);
  const onEventRef = useRef(onEvent);
  const { toast } = useToast();
  const toastRef = useRef(toast);
  useEffect(() => { onEventRef.current = onEvent; });
  useEffect(() => { toastRef.current = toast; });

  useEffect(() => {
    if (!isSupabaseEnabled()) return;
    const client = getSupabase();
    if (!client) return;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let warned = false;
    let everConnected = false;

    const teardown = () => {
      for (const ch of channelsRef.current) {
        try { ch.unsubscribe(); } catch { /* ignore */ }
      }
      channelsRef.current = [];
    };

    const scheduleRetry = () => {
      if (cancelled) return;
      if (attempt >= MAX_RECONNECT_ATTEMPTS) {
        if (!warned) {
          warned = true;
          toastRef.current("warning", "Sync reconnect failing — pull to refresh manually");
        }
        return;
      }
      const delay = RECONNECT_DELAYS_MS[attempt];
      attempt += 1;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { connect(); }, delay);
    };

    const handleFailure = () => {
      if (cancelled) return;
      setStatus("error");
      teardown();
      scheduleRetry();
    };

    const connect = () => {
      if (cancelled) return;
      teardown();

      const channels: RealtimeChannel[] = [];
      try {
        for (const table of TABLES) {
          const ch = subscribeToTable(table, (t, eventType, row) => {
            const rowId = (row as { id?: string }).id;
            if (rowId && recentWrites.has(rowId)) return; // suppress own echo
            onEventRef.current?.({ table: t, eventType: eventType as RealtimeEvent["eventType"], row });
          });
          if (ch) {
            // Re-attach a status listener; supabase-js calls this on every state change.
            ch.subscribe((subStatus) => {
              if (cancelled) return;
              if (subStatus === "SUBSCRIBED") {
                everConnected = true;
                attempt = 0;
                warned = false;
                setStatus("connected");
              } else if (subStatus === "CHANNEL_ERROR" || subStatus === "CLOSED" || subStatus === "TIMED_OUT") {
                handleFailure();
              }
            });
            channels.push(ch);
          }
        }
      } catch {
        handleFailure();
        return;
      }

      channelsRef.current = channels;
      if (channels.length === 0) {
        handleFailure();
        return;
      }
      // Optimistic: subscribe() is async; status will flip to "connected" via the callback above.
      setStatus("connected");
    };

    const handleOnline = () => {
      // Only re-run subscribe if we had a working session previously; resets backoff window.
      if (!everConnected) return;
      attempt = 0;
      warned = false;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      connect();
    };

    connect();
    window.addEventListener("online", handleOnline);

    return () => {
      cancelled = true;
      window.removeEventListener("online", handleOnline);
      if (retryTimer) clearTimeout(retryTimer);
      teardown();
    };
  }, []);

  const isEnabled = isSupabaseEnabled();

  return { status, isEnabled };
}

// ---------------------------------------------------------------------------
// Converter helpers for realtime event rows
// ---------------------------------------------------------------------------

export function convertRealtimeRow(table: string, row: Record<string, unknown>) {
  switch (table) {
    case "leads": return rowToLead(row as unknown as LeadRow);
    case "canvass_stops": return rowToCanvass(row as unknown as CanvassRow);
    case "db_records": return rowToDbRecord(row as unknown as DbRecordRow);
    case "day_logs": return rowToDayLog(row as unknown as DayLogRow);
    case "blocklist": return (row as { name: string }).name;
    default: return row;
  }
}
