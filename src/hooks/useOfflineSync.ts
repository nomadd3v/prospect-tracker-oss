/**
 * Flushes the offline write queue when the app comes back online.
 * Also listens for sync errors and shows toasts.
 */

import { useEffect } from "react";
import { useOnlineStatus } from "./useOnlineStatus";
import { useToast } from "../components/ui/Toast";
import { flushQueue, onQueueEvent, type QueuedWrite } from "../lib/offlineQueue";
import { dedupeById, getSupabase, onSyncError } from "../lib/supabase";

async function executeQueueItem(item: QueuedWrite): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  if (item.operation === "upsert") {
    const rows = dedupeById(item.payload as Record<string, unknown>[]);
    const { error } = await client.from(item.table).upsert(rows);
    // BUSINESS RULE: throw so flushQueue captures the Supabase message in lastError
    if (error) throw new Error(error.message);
    return true;
  }

  if (item.operation === "delete") {
    const keys = item.payload as string[];
    const col = item.keyCol ?? "id";
    const { error } = await client.from(item.table).delete().in(col, keys);
    if (error) throw new Error(error.message);
    return true;
  }

  return false;
}

export function useOfflineSync() {
  const online = useOnlineStatus();
  const { toast } = useToast();

  // Flush queue when coming back online.
  //
  // Guard on getSupabase() as well as `online`: `!client` means "Supabase
  // isn't configured for this build" (missing env vars), not "device is
  // offline" — `executeQueueItem` returns `false` for every item in that
  // case, which flushQueue counts as a failed attempt (increments
  // `retries`, eventually dead-lettering the item and toasting "Write gave
  // up — check Settings"). Since upsertRows/deleteRows now enqueue offline
  // uniformly for every table (not just blocklist/lists, which already had
  // this gap), skipping the flush attempt entirely in unconfigured builds
  // avoids turning that uniformity into dead-letter/toast churn.
  useEffect(() => {
    if (!online || !getSupabase()) return;
    flushQueue(executeQueueItem).then((n) => {
      if (n > 0) toast("success", `Synced ${n} queued write${n !== 1 ? "s" : ""}`);
    });
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for queue events
  useEffect(() => {
    return onQueueEvent((event, detail) => {
      if (event === "queued") toast("warning", detail || "Write queued for retry");
      else if (event === "dead") toast("error", detail || "Write gave up — check Settings");
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for sync errors
  useEffect(() => {
    return onSyncError((msg) => {
      toast("error", msg);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
