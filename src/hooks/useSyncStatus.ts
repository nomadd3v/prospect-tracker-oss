// Combines online state with last sync / last error timestamps for the sync indicator.
import { useEffect, useState } from "react";
import { onSyncOk, onSyncError } from "../lib/supabase";
import { useOnlineStatus } from "./useOnlineStatus";

export interface SyncStatus {
  online: boolean;
  lastSyncAt: number | null;
  lastErrorAt: number | null;
}

/** Current sync status; updates as syncs succeed or fail. */
export function useSyncStatus(): SyncStatus {
  const online = useOnlineStatus();
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [lastErrorAt, setLastErrorAt] = useState<number | null>(null);

  useEffect(() => {
    const offOk = onSyncOk(() => setLastSyncAt(Date.now()));
    const offErr = onSyncError(() => setLastErrorAt(Date.now()));
    return () => { offOk(); offErr(); };
  }, []);

  return { online, lastSyncAt, lastErrorAt };
}
