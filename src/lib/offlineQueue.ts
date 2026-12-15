/**
 * Offline write queue — stores failed Supabase mutations in localStorage
 * and retries them when connection is restored.
 *
 * Dead-letter behavior: items that exhaust their retry budget move to a
 * separate DEAD_KEY bucket instead of being silently dropped. The rep can
 * retry or export the dead queue from Settings. This protects field data
 * from the "queue spun 10× on a transient schema error, then vanished"
 * failure mode.
 */

import { generateId } from "./uuid";

const QUEUE_KEY = "bb-offline-queue";
const DEAD_KEY = "bb-offline-queue-dead";
const MAX_RETRIES = 10;

export interface QueuedWrite {
  id: string;
  table: string;
  operation: "upsert" | "delete";
  payload: unknown;
  timestamp: string;
  retries: number;
  /**
   * Column to filter on for delete operations. Defaults to "id" when absent.
   * Set to "name" for tables like blocklist that use a name primary key.
   */
  keyCol?: string;
  /** Only set on dead-letter entries. Last executor error message, if any. */
  lastError?: string;
}

type QueueEvent = "queued" | "flushed" | "error" | "dead";
type QueueListener = (event: QueueEvent, detail?: string) => void;
const listeners = new Set<QueueListener>();

/** Subscribe to queue events (queued, flushed, dead-lettered); returns an unsubscribe function. */
export function onQueueEvent(fn: QueueListener) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(event: QueueEvent, detail?: string) {
  for (const fn of listeners) fn(event, detail);
}

function loadBucket(key: string): QueuedWrite[] {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}

function saveBucket(key: string, bucket: QueuedWrite[]) {
  try {
    localStorage.setItem(key, JSON.stringify(bucket));
  } catch {
    // QuotaExceededError — drop the last entry (it's too large to queue)
    if (bucket.length > 0) {
      console.warn(`[offlineQueue] quota exceeded writing ${key} — dropping entry ${bucket[bucket.length - 1].id}`);
      try { localStorage.setItem(key, JSON.stringify(bucket.slice(0, -1))); } catch { /* still full — give up */ }
    }
  }
}

function loadQueue(): QueuedWrite[] { return loadBucket(QUEUE_KEY); }
function saveQueue(queue: QueuedWrite[]) { saveBucket(QUEUE_KEY, queue); }
function loadDead(): QueuedWrite[] { return loadBucket(DEAD_KEY); }
function saveDead(dead: QueuedWrite[]) { saveBucket(DEAD_KEY, dead); }

/** Queue a failed write for retry (upsert or delete on a table). */
export function enqueue(
  table: string,
  operation: "upsert" | "delete",
  payload: unknown,
  keyCol?: string,
) {
  const queue = loadQueue();
  const entry: QueuedWrite = {
    id: generateId(),
    table,
    operation,
    payload,
    timestamp: new Date().toISOString(),
    retries: 0,
  };
  if (keyCol) entry.keyCol = keyCol;
  queue.push(entry);
  saveQueue(queue);
  emit("queued", `${operation} on ${table} queued for retry`);
}

/** Number of writes waiting for retry. */
export function getQueueLength(): number {
  return loadQueue().length;
}

/** Number of writes that exhausted their retries. */
export function getDeadQueueLength(): number {
  return loadDead().length;
}

/** Writes that exhausted their retries, for manual recovery. */
export function getDeadQueue(): QueuedWrite[] {
  return loadDead();
}

/** Move all dead-letter items back to the active queue with retries reset. */
export function retryDeadQueue(): number {
  const dead = loadDead();
  if (dead.length === 0) return 0;
  const queue = loadQueue();
  for (const item of dead) {
    queue.push({ ...item, retries: 0, lastError: undefined });
  }
  saveQueue(queue);
  saveDead([]);
  emit("queued", `${dead.length} dead-letter write(s) re-queued`);
  return dead.length;
}

/** Drop all dead-letter items permanently (after rep has exported or given up). */
export function clearDeadQueue(): number {
  const count = loadDead().length;
  saveDead([]);
  return count;
}

/** Serialize the dead queue as pretty JSON for manual recovery / support tickets. */
export function exportDeadQueueJson(): string {
  return JSON.stringify(loadDead(), null, 2);
}

/** Replay queued writes through `executor`; returns how many succeeded. */
export async function flushQueue(
  executor: (item: QueuedWrite) => Promise<boolean>,
): Promise<number> {
  const queue = loadQueue();
  if (queue.length === 0) return 0;

  const remaining: QueuedWrite[] = [];
  const newlyDead: QueuedWrite[] = [];
  let flushed = 0;

  for (const item of queue) {
    let ok = false;
    let errMsg: string | undefined;
    try {
      ok = await executor(item);
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }

    if (ok) {
      flushed++;
      continue;
    }

    item.retries++;
    if (errMsg) item.lastError = errMsg;
    if (item.retries >= MAX_RETRIES) {
      newlyDead.push(item);
    } else {
      remaining.push(item);
    }
  }

  saveQueue(remaining);
  if (newlyDead.length > 0) {
    const dead = loadDead();
    dead.push(...newlyDead);
    saveDead(dead);
    emit("dead", `${newlyDead.length} write(s) gave up after ${MAX_RETRIES} retries — check Settings`);
  }
  if (flushed > 0) emit("flushed", `${flushed} queued write(s) synced`);
  if (remaining.length > 0) emit("error", `${remaining.length} write(s) still pending`);
  return flushed;
}
