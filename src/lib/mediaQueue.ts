// Durable offline queue for field media (voice memos + storefront photos).
//
// Field coverage is spotty, and a recording is irreplaceable, so this queue is
// deliberately NOT lib/offlineQueue.ts: there is no retry cap and no
// dead-letter — an item stays on the device until its object is uploaded AND
// its field_media row is inserted. Failures are surfaced (lastError + the
// "N not uploaded" banner), never dropped.
//
// Blobs live in a BlobStore (Capacitor Filesystem on the APK, IndexedDB on the
// web PWA); the small metadata index lives in localStorage.

import { Capacitor } from "@capacitor/core";
import {
  captureToRow,
  currentRepId,
  currentUserId,
  refreshRepId,
  knownRepForUser,
  insertMediaRow,
  uploadObject,
  type CaptureMeta,
} from "./fieldMedia";
import { wasActiveAt } from "./signInWindows";

export interface QueuedMedia extends CaptureMeta {
  queuedAt: string;
  attempts: number;
  /** 2 = queued by stamping code. Absent = true legacy (pre-stamping). */
  stampV?: number;
  lastError?: string;
  /** Audit trail when a held item was reassigned to the signed-in rep. */
  reassignedFrom?: { repId: string | null; userId: string | null; at: string };
}

export interface BlobStore {
  put(id: string, blob: Blob): Promise<void>;
  get(id: string): Promise<Blob | null>;
  remove(id: string): Promise<void>;
}

export interface MediaQueueDeps {
  store: BlobStore;
  upload: (path: string, blob: Blob, mime: string) => Promise<void>;
  insertRow: typeof insertMediaRow;
  repId: () => Promise<string | null>;
  /** Re-resolve the session's rep from the server (refreshing the cache). */
  freshRepId?: () => Promise<string | null>;
  /** Auth user id of the current session (stamped at capture; optional for tests). */
  userId?: () => Promise<string | null>;
  /** Persisted uid -> rep map, to stamp the rep when the live lookup fails offline. */
  knownRep?: (uid: string | null) => string | null;
  isOnline: () => boolean;
  storageKey?: string;
}

export type DrainResult = { uploaded: string[]; failed: string[]; skipped?: "offline" | "busy" | "no-rep"; held?: string[] };

/**
 * Whose is a queued item, relative to the signed-in session?
 *  - "mine":    stamped repId equals the session's rep, or (rep unknown at capture)
 *               stamped userId equals the session's user.
 *  - "other":   stamped for a different rep/user; held until that rep signs in.
 *  - "legacy":  no stamp at all (queued before stamping). Capture identity is
 *               unknowable, so it is HELD, never auto-attributed; the signed-in
 *               rep may explicitly claim() it.
 */
export type Ownership = "mine" | "other" | "legacy";

/** Classify a queued capture relative to the signed-in rep/user (see Ownership). */
export function ownership(item: CaptureMeta, rep: string | null, uid: string | null): Ownership {
  if (item.repId) {
    if (item.repId === rep) return "mine";
    // Same signed-in human but the rep id differs: stale uid->rep cache or a
    // server-side reassignment. Not another person; RLS re-checks on upload.
    return item.userId && item.userId === uid ? "mine" : "other";
  }
  if (item.userId) return item.userId === uid ? "mine" : "other";
  return "legacy";
}

const DEFAULT_KEY = "bb.fieldMediaQueue.v1";

/** Create the durable capture queue (metadata in storage, blobs in a pluggable store) with injected dependencies for testing. */
export function createMediaQueue(deps: MediaQueueDeps) {
  const key = deps.storageKey ?? DEFAULT_KEY;
  const listeners = new Set<(items: QueuedMedia[]) => void>();
  let draining: Promise<DrainResult> | null = null;

  function read(): QueuedMedia[] {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as QueuedMedia[]) : [];
    } catch {
      return [];
    }
  }
  function write(items: QueuedMedia[]) {
    localStorage.setItem(key, JSON.stringify(items));
    for (const fn of listeners) fn(items);
  }

  async function enqueue(meta: CaptureMeta, blob: Blob): Promise<QueuedMedia> {
    // Blob first: an index entry must never point at a missing blob.
    await deps.store.put(meta.id, blob);
    // Stamp the capturing identity NOW. Lookups are best effort (offline); an
    // unknown rep is still pinned by userId. Caller-supplied stamps win.
    const [userId, repId] = await Promise.all([
      deps.userId ? deps.userId().catch(() => null) : Promise.resolve(null),
      deps.repId().catch(() => null),
    ]);
    const item: QueuedMedia = {
      ...meta,
      stampV: 2,
      repId: meta.repId ?? repId ?? deps.knownRep?.(meta.userId ?? userId) ?? null,
      userId: meta.userId ?? userId,
      queuedAt: new Date().toISOString(), attempts: 0,
    };
    write([...read().filter((q) => q.id !== meta.id), item]);
    return item;
  }

  /** Link a not-yet-uploaded capture to a stop/lead (it uploads with the link). */
  function setLink(id: string, link: { stopId?: string | null; leadId?: string | null }): boolean {
    const items = read();
    const i = items.findIndex((q) => q.id === id);
    if (i < 0) return false;
    items[i] = { ...items[i], ...link };
    write(items);
    return true;
  }

  async function drainOnce(): Promise<DrainResult> {
    const items = read();
    if (items.length === 0) return { uploaded: [], failed: [] };
    if (!deps.isOnline()) return { uploaded: [], failed: [], skipped: "offline" };
    let rep: string | null;
    try {
      rep = await deps.repId();
    } catch (e) {
      markAll(items, e);
      return { uploaded: [], failed: items.map((q) => q.id) };
    }
    if (!rep) return { uploaded: [], failed: [], skipped: "no-rep" };
    let uid: string | null = null;
    try { uid = deps.userId ? await deps.userId() : null; } catch { uid = null; }

    // Before holding anything as another rep's, re-resolve the rep from the server:
    // a stale bb.repByUid.v1 entry must not strand the signed-in rep's own items.
    if (deps.freshRepId && items.some((q) => ownership(q, rep, uid) === "other")) {
      try { rep = (await deps.freshRepId()) ?? rep; } catch { /* offline: keep cached rep */ }
    }

    const uploaded: string[] = [];
    const failed: string[] = [];
    const held: string[] = [];
    // Oldest first so the server transcribes in capture order.
    for (const item of [...items].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))) {
      // Re-read: setLink may have changed the item while an earlier upload ran.
      const current = read().find((q) => q.id === item.id);
      if (!current) continue;
      // Never upload under the session's rep unless the item is that rep's.
      if (ownership(current, rep, uid) !== "mine") { held.push(current.id); continue; }
      try {
        const blob = await deps.store.get(current.id);
        if (!blob) throw new Error("audio/photo data missing on device");
        const row = captureToRow(current, rep);
        await deps.upload(row.storage_path, blob, current.mime);
        await deps.insertRow(row);
        write(read().filter((q) => q.id !== current.id));
        await deps.store.remove(current.id).catch(() => undefined);
        uploaded.push(current.id);
      } catch (e) {
        failed.push(current.id);
        write(read().map((q) => (q.id === current.id
          ? { ...q, attempts: q.attempts + 1, lastError: errText(e) }
          : q)));
      }
    }
    return held.length ? { uploaded, failed, held } : { uploaded, failed };
  }

  function markAll(items: QueuedMedia[], e: unknown) {
    const msg = errText(e);
    write(read().map((q) => (items.some((i) => i.id === q.id) ? { ...q, attempts: q.attempts + 1, lastError: msg } : q)));
  }

  /** Single-flight drain: concurrent callers share the in-flight pass. */
  function drain(): Promise<DrainResult> {
    if (!draining) {
      draining = drainOnce().finally(() => { draining = null; });
    }
    return draining;
  }

  /** Items this session may not upload (other rep's, or unstamped legacy). */
  function heldFor(rep: string | null, uid: string | null): { item: QueuedMedia; kind: "other" | "legacy" }[] {
    return read().flatMap((item) => {
      const o = ownership(item, rep, uid);
      return o === "mine" ? [] : [{ item, kind: o }];
    });
  }

  /** Items this session owns (counted as pending uploads). */
  function mineFor(rep: string | null, uid: string | null): QueuedMedia[] {
    return read().filter((q) => ownership(q, rep, uid) === "mine");
  }

  /**
   * May this session claim this unstamped item?
   *  - admin/owner: yes (can resolve any unattributed item).
   *  - plain rep: only a TRUE legacy item (no stampV) whose capture time falls in a
   *    window where this same user was the active user on this device.
   *    Items queued by stamping code whose rep AND user both failed to resolve
   *    (stampV set, no stamp) are admin-only: the ledger cannot vouch for them.
   */
  function canClaim(item: QueuedMedia, uid: string | null, isAdmin: boolean): boolean {
    if (isAdmin) return true;
    if (item.repId || item.userId) return false; // stamped for someone else: admin-only reassign
    if (item.stampV || !uid) return false;
    return wasActiveAt(uid, item.capturedAt);
  }

  /** Explicit, confirmed claim of an unstamped item by the signed-in rep. */
  function claim(id: string, rep: string, uid: string | null, isAdmin = false): boolean {
    const items = read();
    const i = items.findIndex((q) => q.id === id);
    if (i < 0 || ownership(items[i], rep, uid) === "mine" || !canClaim(items[i], uid, isAdmin)) return false;
    items[i] = {
      ...items[i], repId: rep, userId: uid,
      reassignedFrom: { repId: items[i].repId ?? null, userId: items[i].userId ?? null, at: new Date().toISOString() },
    };
    write(items);
    return true;
  }

  /** Rep-confirmed discard of a stuck item (the only way an item leaves unuploaded). */
  async function discard(id: string): Promise<void> {
    write(read().filter((q) => q.id !== id));
    await deps.store.remove(id).catch(() => undefined);
  }

  /** The local blob, e.g. to play a memo that hasn't uploaded yet. */
  function getBlob(id: string): Promise<Blob | null> {
    return deps.store.get(id);
  }

  return {
    enqueue,
    drain,
    setLink,
    discard,
    heldFor,
    mineFor,
    canClaim,
    claim,
    getBlob,
    list: read,
    size: () => read().length,
    subscribe(fn: (items: QueuedMedia[]) => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

function errText(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

// ---------------------------------------------------------------------------
// Blob stores
// ---------------------------------------------------------------------------

const QUEUE_DIR = "field-media-queue";

/** APK: app-private files dir via @capacitor/filesystem (base64 payloads). */
export function filesystemBlobStore(): BlobStore {
  const fsMod = () => import("@capacitor/filesystem");
  return {
    async put(id, blob) {
      const { Filesystem, Directory } = await fsMod();
      await Filesystem.writeFile({
        path: `${QUEUE_DIR}/${id}`,
        data: await blobToBase64(blob),
        directory: Directory.Data,
        recursive: true,
      });
      // Keep the mime alongside so the Blob round-trips with its type.
      await Filesystem.writeFile({
        path: `${QUEUE_DIR}/${id}.type`,
        data: btoa(blob.type || "application/octet-stream"),
        directory: Directory.Data,
        recursive: true,
      });
    },
    async get(id) {
      const { Filesystem, Directory } = await fsMod();
      try {
        const [{ data }, typeRes] = await Promise.all([
          Filesystem.readFile({ path: `${QUEUE_DIR}/${id}`, directory: Directory.Data }),
          Filesystem.readFile({ path: `${QUEUE_DIR}/${id}.type`, directory: Directory.Data }).catch(() => null),
        ]);
        const type = typeRes ? atob(String(typeRes.data)) : "";
        return base64ToBlob(String(data), type);
      } catch {
        return null;
      }
    },
    async remove(id) {
      const { Filesystem, Directory } = await fsMod();
      await Filesystem.deleteFile({ path: `${QUEUE_DIR}/${id}`, directory: Directory.Data }).catch(() => undefined);
      await Filesystem.deleteFile({ path: `${QUEUE_DIR}/${id}.type`, directory: Directory.Data }).catch(() => undefined);
    },
  };
}

/** Web PWA: IndexedDB stores Blobs natively. */
export function indexedDbBlobStore(dbName = "bb-field-media"): BlobStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("blobs");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction("blobs", mode);
      const req = fn(t.objectStore("blobs"));
      t.oncomplete = () => { db.close(); resolve(req.result); };
      t.onerror = () => { db.close(); reject(t.error); };
    });
  };
  return {
    async put(id, blob) { await tx("readwrite", (s) => s.put(blob, id)); },
    async get(id) { return ((await tx("readonly", (s) => s.get(id))) as Blob | undefined) ?? null; },
    async remove(id) { await tx("readwrite", (s) => s.delete(id)); },
  };
}

/** Encode a Blob as base64 (for storage backends that cannot hold binary). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    bin += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Decode base64 back into a Blob of the given MIME type. */
export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// ---------------------------------------------------------------------------
// App singleton + auto-drain
// ---------------------------------------------------------------------------

let _queue: ReturnType<typeof createMediaQueue> | null = null;

/** Shared media queue wired to the real storage and upload dependencies. */
export function mediaQueue() {
  if (!_queue) {
    _queue = createMediaQueue({
      store: Capacitor.isNativePlatform() ? filesystemBlobStore() : indexedDbBlobStore(),
      upload: uploadObject,
      insertRow: insertMediaRow,
      repId: () => currentRepId(),
      freshRepId: refreshRepId,
      userId: currentUserId,
      knownRep: knownRepForUser,
      isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
    });
  }
  return _queue;
}

let autoDrainStarted = false;

/** Drain now, whenever the device comes back online, and every 60 s while items wait. */
export function startMediaQueueAutoDrain(): void {
  if (autoDrainStarted || typeof window === "undefined") return;
  autoDrainStarted = true;
  const q = mediaQueue();
  const kick = () => { if (q.size() > 0) void q.drain(); };
  window.addEventListener("online", kick);
  setInterval(kick, 60_000);
  kick();
}
