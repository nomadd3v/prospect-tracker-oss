// Small status dot showing sync state (synced, pending, offline, failed).
import { useEffect, useState } from "react";
import { useSyncStatus } from "../hooks/useSyncStatus";
import { getQueueLength, getDeadQueueLength, onQueueEvent } from "../lib/offlineQueue";

const STALE_MS = 60_000;

/**
 * Header sync indicator. Combines Supabase write health (green/red/dim dot)
 * with offline-queue state (pending + dead-letter counts as trailing badges).
 * BUSINESS RULE: the rep must always be able to glance at the header and know
 * whether their field writes are actually landing. Silent buffering = bad.
 */
export default function SyncDot() {
  const { online, lastSyncAt, lastErrorAt } = useSyncStatus();
  const [now, setNow] = useState(() => Date.now());
  const [queueLen, setQueueLen] = useState(() => getQueueLength());
  const [deadLen, setDeadLen] = useState(() => getDeadQueueLength());

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const refresh = () => { setQueueLen(getQueueLength()); setDeadLen(getDeadQueueLength()); };
    const unsub = onQueueEvent(refresh);
    const poll = setInterval(refresh, 2_000);
    return () => { unsub(); clearInterval(poll); };
  }, []);

  const recentError = lastErrorAt !== null && (!lastSyncAt || lastErrorAt > lastSyncAt);
  const stale = lastSyncAt !== null && now - lastSyncAt > STALE_MS;
  const bad = !online || recentError || stale;

  const color = bad ? "bg-danger" : lastSyncAt ? "bg-ok" : "bg-hover";
  const stateLabel = !online
    ? "Offline"
    : recentError
    ? "Sync error"
    : lastSyncAt
    ? `Synced ${Math.round((now - lastSyncAt) / 1000)}s ago`
    : "Waiting for first sync";

  const parts = [stateLabel];
  if (queueLen > 0) parts.push(`${queueLen} pending`);
  if (deadLen > 0) parts.push(`${deadLen} failed — see Settings`);
  const title = parts.join(" · ");

  return (
    <span className="inline-flex items-center gap-1" title={title} aria-label={title}>
      <span className={`inline-block w-2 h-2 rounded-full ${color}`} />
      {queueLen > 0 && (
        <span className="text-[10px] leading-none font-mono text-warn-fg">
          {queueLen}↑
        </span>
      )}
      {deadLen > 0 && (
        <span className="text-[10px] leading-none font-mono text-danger-fg">
          !{deadLen}
        </span>
      )}
    </span>
  );
}
