// Unit tests for mediaQueue.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createMediaQueue, base64ToBlob, blobToBase64, type BlobStore, type MediaQueueDeps } from "./mediaQueue";
import type { CaptureMeta, FieldMediaRow } from "./fieldMedia";
import { touchSignIn } from "./signInWindows";

const REP = "00000000-0000-4000-a000-000000000001";

function memStore(): BlobStore & { map: Map<string, Blob> } {
  const map = new Map<string, Blob>();
  return {
    map,
    async put(id, b) { map.set(id, b); },
    async get(id) { return map.get(id) ?? null; },
    async remove(id) { map.delete(id); },
  };
}

function meta(id: string, over: Partial<CaptureMeta> = {}): CaptureMeta {
  return { id, kind: "voice", mime: "audio/webm", bytes: 3, capturedAt: `2026-10-15T14:0${id.slice(-1)}:00Z`, ...over };
}

let online = true;
function makeDeps(over: Partial<MediaQueueDeps> = {}) {
  const store = memStore();
  const uploads: string[] = [];
  const rows: FieldMediaRow[] = [];
  const deps: MediaQueueDeps = {
    store,
    upload: vi.fn(async (path: string) => { uploads.push(path); }),
    insertRow: vi.fn(async (row: FieldMediaRow) => { rows.push(row); }),
    repId: async () => REP,
    isOnline: () => online,
    storageKey: "test.mediaQueue",
    ...over,
  };
  return { deps, store, uploads, rows };
}

beforeEach(() => {
  localStorage.clear();
  online = true;
});

describe("media queue — durable offline capture", () => {
  it("keeps captures on the device while offline", async () => {
    online = false;
    const { deps, store } = makeDeps();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["abc"], { type: "audio/webm" }));
    const res = await q.drain();
    expect(res.skipped).toBe("offline");
    expect(q.size()).toBe(1);
    expect(store.map.has("m1")).toBe(true);
  });

  it("uploads object + inserts row, then clears local copy, oldest first", async () => {
    const { deps, store, uploads, rows } = makeDeps();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m2"), new Blob(["b"]));
    await q.enqueue(meta("m1"), new Blob(["a"]));
    const res = await q.drain();
    expect(res.uploaded).toEqual(["m1", "m2"]);
    expect(uploads).toEqual([`${REP}/voice/m1.webm`, `${REP}/voice/m2.webm`]);
    expect(rows.map((r) => r.id)).toEqual(["m1", "m2"]);
    expect(q.size()).toBe(0);
    expect(store.map.size).toBe(0);
  });

  it("never drops a failed capture — no retry cap, error surfaced", async () => {
    const { deps, store } = makeDeps({ upload: vi.fn(async () => { throw new Error("upload 503: down"); }) });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    for (let i = 0; i < 15; i++) await q.drain();
    const [item] = q.list();
    expect(item.attempts).toBe(15);
    expect(item.lastError).toContain("503");
    expect(store.map.has("m1")).toBe(true);
  });

  it("keeps the blob if the row insert fails after upload (retry is idempotent)", async () => {
    let fail = true;
    const { deps, uploads } = makeDeps({
      insertRow: vi.fn(async () => { if (fail) throw new Error("field_media insert: network"); }),
    });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    await q.drain();
    expect(q.size()).toBe(1);
    fail = false;
    await q.drain();
    expect(q.size()).toBe(0);
    expect(uploads).toHaveLength(2); // re-upload is a duplicate → treated as success by uploadObject
  });

  it("waits (does not fail) when signed out / not a linked rep", async () => {
    const { deps } = makeDeps({ repId: async () => null });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    expect((await q.drain()).skipped).toBe("no-rep");
    expect(q.list()[0].attempts).toBe(0);
  });

  it("uploads with a stop link set while it was still queued", async () => {
    online = false;
    const { deps, rows } = makeDeps();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("p1", { kind: "photo", mime: "image/jpeg" }), new Blob(["x"]));
    expect(q.setLink("p1", { stopId: "stop-9" })).toBe(true);
    expect(q.setLink("nope", { stopId: "s" })).toBe(false);
    online = true;
    await q.drain();
    expect(rows[0]).toMatchObject({ id: "p1", stop_id: "stop-9", kind: "photo", storage_path: `${REP}/photo/p1.jpg` });
  });

  it("single-flight: concurrent drains share one pass", async () => {
    const { deps } = makeDeps();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    const [a, b] = await Promise.all([q.drain(), q.drain()]);
    expect(a).toBe(b);
    expect(deps.upload).toHaveBeenCalledTimes(1);
  });

  it("discard is the only way an unuploaded item leaves", async () => {
    online = false;
    const { deps, store } = makeDeps();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    await q.discard("m1");
    expect(q.size()).toBe(0);
    expect(store.map.size).toBe(0);
  });

  it("notifies subscribers on change", async () => {
    const { deps } = makeDeps();
    const q = createMediaQueue(deps);
    const seen: number[] = [];
    const off = q.subscribe((items) => seen.push(items.length));
    await q.enqueue(meta("m1"), new Blob(["a"]));
    await q.drain();
    off();
    expect(seen[0]).toBe(1);
    expect(seen[seen.length - 1]).toBe(0);
  });

  it("base64 round-trips binary audio bytes exactly", async () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 37) % 256);
    const b64 = await blobToBase64(new Blob([bytes]));
    const back = new Uint8Array(await base64ToBlob(b64, "audio/webm").arrayBuffer());
    expect(back).toEqual(bytes);
  });
});

describe("media queue — rep stamping (shared tablet)", () => {
  const REP_A = "00000000-0000-4000-a000-00000000000a";
  const REP_B = "00000000-0000-4000-a000-00000000000b";
  let session = { rep: REP_A as string | null, uid: "uid-a" as string | null };
  const sess = (over: Partial<MediaQueueDeps> = {}) =>
    makeDeps({ repId: async () => session.rep, userId: async () => session.uid, ...over });

  beforeEach(() => { session = { rep: REP_A, uid: "uid-a" }; });

  it("stamps rep + user at capture time", async () => {
    const { deps } = sess();
    const q = createMediaQueue(deps);
    const item = await q.enqueue(meta("m1"), new Blob(["a"]));
    expect(item.repId).toBe(REP_A);
    expect(item.userId).toBe("uid-a");
  });

  it("rep A's offline capture is NOT uploaded under rep B, and uploads under A later", async () => {
    online = false;
    const { deps, rows, uploads } = sess();
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    online = true;
    session = { rep: REP_B, uid: "uid-b" };
    const res = await q.drain();
    expect(res.held).toEqual(["m1"]);
    expect(rows).toHaveLength(0);
    expect(uploads).toHaveLength(0);
    expect(q.size()).toBe(1);
    expect(q.list()[0].attempts).toBe(0);
    expect(q.heldFor(REP_B, "uid-b")[0].kind).toBe("other");
    session = { rep: REP_A, uid: "uid-a" };
    await q.drain();
    expect(rows).toHaveLength(1);
    expect(rows[0].rep_id).toBe(REP_A);
    expect(uploads[0].startsWith(`${REP_A}/`)).toBe(true);
    expect(q.size()).toBe(0);
  });

  it("B's own capture uploads while A's stays held", async () => {
    const { deps, rows } = sess();
    const q = createMediaQueue(deps);
    online = false;
    await q.enqueue(meta("m1"), new Blob(["a"]));
    session = { rep: REP_B, uid: "uid-b" };
    await q.enqueue(meta("m2"), new Blob(["b"]));
    online = true;
    await q.drain();
    expect(rows.map((r) => r.id)).toEqual(["m2"]);
    expect(rows[0].rep_id).toBe(REP_B);
    expect(q.list().map((i) => i.id)).toEqual(["m1"]);
  });

  it("capture with rep lookup unavailable offline is pinned by userId", async () => {
    const { deps, rows } = sess({ repId: async () => { throw new Error("offline"); } });
    const q = createMediaQueue(deps);
    const item = await q.enqueue(meta("m1"), new Blob(["a"]));
    expect(item.repId).toBeNull();
    expect(item.userId).toBe("uid-a");
    session = { rep: REP_B, uid: "uid-b" };
    const d2 = createMediaQueue({ ...deps, repId: async () => session.rep });
    expect((await d2.drain()).held).toEqual(["m1"]);
    expect(rows).toHaveLength(0);
  });
});

describe("media queue — legacy unstamped items", () => {
  const REP_A = "00000000-0000-4000-a000-00000000000a";
  const legacy = (id: string) => ({ ...meta(id), queuedAt: "2026-10-01T00:00:00Z", attempts: 0 });

  it("holds legacy items instead of attributing them to the current user", async () => {
    const { deps, rows } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    localStorage.setItem("test.mediaQueue", JSON.stringify([legacy("m1")]));
    const q = createMediaQueue(deps);
    const res = await q.drain();
    expect(res.held).toEqual(["m1"]);
    expect(rows).toHaveLength(0);
    expect(q.heldFor(REP_A, "uid-a")).toEqual([{ item: expect.objectContaining({ id: "m1" }), kind: "legacy" }]);
  });

  it("uploads a legacy item only after the rep explicitly claims it", async () => {
    const { deps, rows, store } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    localStorage.setItem("test.mediaQueue", JSON.stringify([legacy("m1")]));
    await store.put("m1", new Blob(["a"]));
    const q = createMediaQueue(deps);
    expect(q.claim("m1", REP_A, "uid-a", true)).toBe(true);
    expect(q.claim("m1", REP_A, "uid-a", true)).toBe(false); // already stamped
    await q.drain();
    expect(rows[0].rep_id).toBe(REP_A);
  });
});

describe("media queue — held items, claim limits, unresolved stamps", () => {
  const REP_A = "00000000-0000-4000-a000-00000000000a";
  const REP_B = "00000000-0000-4000-a000-00000000000b";
  const legacy = (id: string, at: string) => ({ ...meta(id, { capturedAt: at }), queuedAt: at, attempts: 0 });

  beforeEach(() => { localStorage.removeItem("bb.signInWindows.v1"); });

  it("mineFor excludes another rep's items from the pending count", async () => {
    const { deps } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    expect(q.mineFor(REP_A, "uid-a")).toHaveLength(1);
    expect(q.mineFor(REP_B, "uid-b")).toHaveLength(0);
    expect(q.heldFor(REP_B, "uid-b")).toHaveLength(1);
  });

  it("plain rep may claim a legacy item only inside their own sign-in window", () => {
    const { deps } = makeDeps();
    const q = createMediaQueue(deps);
    touchSignIn("uid-a", new Date("2026-10-15T14:00:00Z"));
    touchSignIn("uid-a", new Date("2026-10-15T16:00:00Z"));
    touchSignIn("uid-b", new Date("2026-10-15T17:00:00Z"));
    const inA = legacy("m1", "2026-10-15T15:00:00Z");
    const duringB = legacy("m2", "2026-10-15T17:00:00Z");
    const before = legacy("m3", "2026-10-01T10:00:00Z");
    expect(q.canClaim(inA, "uid-a", false)).toBe(true);
    expect(q.canClaim(inA, "uid-b", false)).toBe(false);
    expect(q.canClaim(duringB, "uid-a", false)).toBe(false);
    expect(q.canClaim(before, "uid-a", false)).toBe(false);
    expect(q.canClaim(before, "uid-a", true)).toBe(true); // admin
  });

  it("claim() enforces the window", async () => {
    const { deps, store } = makeDeps();
    const q = createMediaQueue(deps);
    localStorage.setItem("test.mediaQueue", JSON.stringify([legacy("m1", "2026-10-01T10:00:00Z")]));
    await store.put("m1", new Blob(["a"]));
    expect(q.claim("m1", REP_A, "uid-a")).toBe(false);
    expect(q.claim("m1", REP_A, "uid-a", true)).toBe(true);
  });

  it("enqueue falls back to the persisted uid->rep map when the live lookup fails", async () => {
    const { deps } = makeDeps({
      repId: async () => { throw new Error("offline"); },
      userId: async () => "uid-a",
      knownRep: (uid) => (uid === "uid-a" ? REP_A : null),
    });
    const q = createMediaQueue(deps);
    const item = await q.enqueue(meta("m1"), new Blob(["a"]));
    expect(item.repId).toBe(REP_A);
  });

  it("an item with rep AND user unresolved is held for everyone and admin-claim only", async () => {
    const { deps, rows } = makeDeps({
      repId: async () => { throw new Error("offline"); },
      userId: async () => { throw new Error("offline"); },
    });
    const q = createMediaQueue(deps);
    const item = await q.enqueue(meta("m1", { capturedAt: "2026-10-15T15:00:00Z" }), new Blob(["a"]));
    expect(item.repId ?? null).toBeNull();
    expect(item.userId ?? null).toBeNull();
    touchSignIn("uid-a", new Date("2026-10-15T14:00:00Z"));
    touchSignIn("uid-a", new Date("2026-10-15T16:00:00Z"));
    expect(q.canClaim(item, "uid-a", false)).toBe(false); // even inside a window
    expect(q.canClaim(item, "uid-a", true)).toBe(true);
    const signedIn = createMediaQueue({ ...deps, repId: async () => REP_A, userId: async () => "uid-a" });
    expect((await signedIn.drain()).held).toEqual(["m1"]);
    expect(rows).toHaveLength(0);
    expect(signedIn.size()).toBe(1); // never lost
  });
});

describe("media queue - stale rep cache, reassign, discard", () => {
  const REP_A = "00000000-0000-4000-a000-0000000000aa";
  const REP_NEW = "00000000-0000-4000-a000-0000000000bb";
  it("re-resolves the rep from the server before holding, and uploads a stale-cache item", async () => {
    const { deps, rows } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    const fresh = vi.fn(async () => REP_NEW);
    // Server reassigned uid-a to REP_NEW; the item is stamped with the old REP_A.
    const q2 = createMediaQueue({ ...deps, repId: async () => REP_NEW, freshRepId: fresh, userId: async () => "uid-a" });
    const res = await q2.drain();
    expect(res.held).toBeUndefined();
    expect(rows).toHaveLength(1);
    expect(rows[0].rep_id ?? (rows[0] as unknown as Record<string, string>).repId).toBe(REP_NEW);
  });

  it("still holds another user's item after the fresh lookup", async () => {
    const { deps, rows } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    await createMediaQueue(deps).enqueue(meta("m1"), new Blob(["a"]));
    const fresh = vi.fn(async () => REP_NEW);
    const q = createMediaQueue({ ...deps, repId: async () => REP_NEW, freshRepId: fresh, userId: async () => "uid-b" });
    expect((await q.drain()).held).toEqual(["m1"]);
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(0);
  });

  it("admin can reassign another rep's held item (audited); plain rep cannot", async () => {
    const { deps } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    const q = createMediaQueue(deps);
    const item = await q.enqueue(meta("m1"), new Blob(["a"]));
    expect(q.canClaim(item, "uid-b", false)).toBe(false);
    expect(q.claim("m1", REP_NEW, "uid-b", false)).toBe(false);
    expect(q.claim("m1", REP_NEW, "uid-b", true)).toBe(true);
    const after = q.list()[0];
    expect(after.repId).toBe(REP_NEW);
    expect(after.reassignedFrom).toMatchObject({ repId: REP_A, userId: "uid-a" });
  });

  it("held items can be discarded so nothing is stuck forever", async () => {
    const { deps, store } = makeDeps({ repId: async () => REP_A, userId: async () => "uid-a" });
    const q = createMediaQueue(deps);
    await q.enqueue(meta("m1"), new Blob(["a"]));
    await q.discard("m1");
    expect(q.size()).toBe(0);
    expect(store.map.has("m1")).toBe(false);
  });
});
