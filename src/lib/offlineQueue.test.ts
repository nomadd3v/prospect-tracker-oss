// Unit tests for offlineQueue.
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  enqueue,
  flushQueue,
  getQueueLength,
  getDeadQueueLength,
  getDeadQueue,
  retryDeadQueue,
  clearDeadQueue,
  exportDeadQueueJson,
  onQueueEvent,
  type QueuedWrite,
} from "./offlineQueue";

// ---------------------------------------------------------------------------
// keyCol tests — name-keyed delete (blocklist) replay correctness
// ---------------------------------------------------------------------------

// Minimal in-memory localStorage shim for the Node test env.
const mem = new Map<string, string>();
const storage: Storage = {
  get length() { return mem.size; },
  clear: () => mem.clear(),
  getItem: (k) => mem.get(k) ?? null,
  key: (i) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k) => { mem.delete(k); },
  setItem: (k, v) => { mem.set(k, v); },
};
Object.defineProperty(globalThis, "localStorage", { value: storage, writable: true });
Object.defineProperty(globalThis, "crypto", {
  value: { randomUUID: () => Math.random().toString(36).slice(2) },
  writable: true,
});

describe("offlineQueue keyCol support", () => {
  beforeEach(() => {
    mem.clear();
  });

  it("stores keyCol on the queued item when provided", () => {
    enqueue("blocklist", "delete", ["fast food", "pizza"], "name");
    const queue = JSON.parse(mem.get("bb-offline-queue") ?? "[]") as QueuedWrite[];
    expect(queue).toHaveLength(1);
    expect(queue[0].keyCol).toBe("name");
    expect(queue[0].payload).toEqual(["fast food", "pizza"]);
  });

  it("omits keyCol from item when not provided (back-compat)", () => {
    enqueue("leads", "delete", ["id-1"]);
    const queue = JSON.parse(mem.get("bb-offline-queue") ?? "[]") as QueuedWrite[];
    expect(queue).toHaveLength(1);
    expect("keyCol" in queue[0]).toBe(false);
  });

  it("passes keyCol through dead-letter round-trip intact", async () => {
    enqueue("blocklist", "delete", ["fast food"], "name");
    for (let i = 0; i < 10; i++) await flushQueue(async () => false);

    const dead = getDeadQueue();
    expect(dead).toHaveLength(1);
    expect(dead[0].keyCol).toBe("name");

    // Retry re-queues — keyCol survives
    retryDeadQueue();
    const queue = JSON.parse(mem.get("bb-offline-queue") ?? "[]") as QueuedWrite[];
    expect(queue[0].keyCol).toBe("name");
  });
});

describe("offlineQueue dead-letter behavior", () => {
  beforeEach(() => {
    mem.clear();
  });

  it("moves items to dead-letter after 10 failed retries", async () => {
    enqueue("leads", "upsert", [{ id: "x", name: "test" }]);
    expect(getQueueLength()).toBe(1);
    expect(getDeadQueueLength()).toBe(0);

    const rejectingExecutor = vi.fn(async () => false);

    for (let i = 0; i < 10; i++) {
      await flushQueue(rejectingExecutor);
    }

    expect(getQueueLength()).toBe(0);
    expect(getDeadQueueLength()).toBe(1);
    expect(rejectingExecutor).toHaveBeenCalledTimes(10);
  });

  it("emits a 'dead' event when an item gives up", async () => {
    enqueue("leads", "upsert", [{ id: "y" }]);

    const events: string[] = [];
    const unsub = onQueueEvent((e) => events.push(e));

    for (let i = 0; i < 10; i++) {
      await flushQueue(async () => false);
    }

    unsub();
    expect(events).toContain("dead");
  });

  it("captures executor exceptions as lastError on the dead entry", async () => {
    enqueue("canvass_stops", "upsert", [{ id: "z" }]);

    for (let i = 0; i < 10; i++) {
      await flushQueue(async () => { throw new Error("boom"); });
    }

    const dead = getDeadQueue();
    expect(dead).toHaveLength(1);
    expect(dead[0].lastError).toBe("boom");
    expect(dead[0].retries).toBe(10);
  });

  it("retryDeadQueue moves items back to active with retries reset", async () => {
    enqueue("leads", "upsert", [{ id: "a" }]);
    for (let i = 0; i < 10; i++) await flushQueue(async () => false);

    expect(getDeadQueueLength()).toBe(1);
    const n = retryDeadQueue();
    expect(n).toBe(1);
    expect(getDeadQueueLength()).toBe(0);
    expect(getQueueLength()).toBe(1);

    // One more successful flush now drains it.
    const okExecutor = vi.fn(async () => true);
    const flushed = await flushQueue(okExecutor);
    expect(flushed).toBe(1);
    expect(getQueueLength()).toBe(0);
  });

  it("exportDeadQueueJson returns valid JSON containing the dead items", async () => {
    enqueue("db_records", "delete", ["id-1"]);
    for (let i = 0; i < 10; i++) await flushQueue(async () => false);

    const json = exportDeadQueueJson();
    const parsed = JSON.parse(json) as QueuedWrite[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0].table).toBe("db_records");
    expect(parsed[0].operation).toBe("delete");
  });

  it("clearDeadQueue drops all dead entries", async () => {
    enqueue("leads", "upsert", [{ id: "b" }]);
    for (let i = 0; i < 10; i++) await flushQueue(async () => false);

    const count = clearDeadQueue();
    expect(count).toBe(1);
    expect(getDeadQueueLength()).toBe(0);
  });

  it("successful flush does not touch the dead queue", async () => {
    enqueue("leads", "upsert", [{ id: "c" }]);

    const flushed = await flushQueue(async () => true);
    expect(flushed).toBe(1);
    expect(getQueueLength()).toBe(0);
    expect(getDeadQueueLength()).toBe(0);
  });
});
