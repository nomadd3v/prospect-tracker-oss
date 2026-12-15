// Unit tests for trackQueue.
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  backoffMs,
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  clearTrackQueue,
  enqueueTrackPoints,
  flushTrackQueue,
  getTrackQueueDepth,
  getTrackQueueMeta,
  loadTrackQueue,
} from "./trackQueue";

const pt = (i: number) => ({ lat: 33 + i * 0.001, lng: -79, ts: new Date(1_756_000_000_000 + i * 1000).toISOString() });

describe("trackQueue — durable fix queue with backoff", () => {
  beforeEach(() => {
    localStorage.clear();
    clearTrackQueue();
  });

  it("enqueues and dedups by ts", () => {
    expect(enqueueTrackPoints([pt(1), pt(2)])).toBe(2);
    expect(enqueueTrackPoints([pt(2), pt(3)])).toBe(3);
    expect(getTrackQueueDepth()).toBe(3);
  });

  it("clears the queue and resets backoff on a successful upload", async () => {
    enqueueTrackPoints([pt(1), pt(2)]);
    const upload = vi.fn().mockResolvedValue(undefined);
    const r = await flushTrackQueue(upload, { now: 1_000 });
    expect(r.outcome).toBe("ok");
    expect(r.uploaded).toBe(2);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]![0]).toHaveLength(2);
    expect(getTrackQueueDepth()).toBe(0);
    expect(getTrackQueueMeta()).toMatchObject({ failures: 0, nextAttemptAt: 0, lastSuccessAt: 1_000 });
  });

  it("keeps every point on failure and schedules exponential backoff — never drops", async () => {
    enqueueTrackPoints([pt(1), pt(2), pt(3)]);
    const upload = vi.fn().mockRejectedValue(new Error("network down"));

    let now = 10_000;
    for (let n = 1; n <= 12; n++) {
      const r = await flushTrackQueue(upload, { now });
      expect(r.outcome).toBe("failed");
      expect(r.remaining).toBe(3);
      expect(r.meta.failures).toBe(n);
      expect(r.meta.nextAttemptAt).toBe(now + backoffMs(n));
      expect(r.meta.lastError).toBe("network down");
      now = r.meta.nextAttemptAt; // jump to when the gate reopens
    }
    // 12 failures > the old offline-queue's 10-retry dead-letter — still all here.
    expect(getTrackQueueDepth()).toBe(3);
    expect(loadTrackQueue().map((p) => p.ts)).toEqual([pt(1).ts, pt(2).ts, pt(3).ts]);
  });

  it("backoff doubles from 5s and caps at 5 min", () => {
    expect(backoffMs(0)).toBe(0);
    expect(backoffMs(1)).toBe(BACKOFF_BASE_MS);
    expect(backoffMs(2)).toBe(BACKOFF_BASE_MS * 2);
    expect(backoffMs(4)).toBe(BACKOFF_BASE_MS * 8);
    expect(backoffMs(20)).toBe(BACKOFF_MAX_MS);
  });

  it("skips (does not call upload) while the backoff gate is closed, unless forced", async () => {
    enqueueTrackPoints([pt(1)]);
    const failing = vi.fn().mockRejectedValue(new Error("x"));
    await flushTrackQueue(failing, { now: 0 }); // failures=1 → gate at 5s
    const upload = vi.fn().mockResolvedValue(undefined);
    const skipped = await flushTrackQueue(upload, { now: 1_000 });
    expect(skipped.outcome).toBe("skipped");
    expect(upload).not.toHaveBeenCalled();
    const forced = await flushTrackQueue(upload, { now: 1_000, force: true });
    expect(forced.outcome).toBe("ok");
    expect(getTrackQueueDepth()).toBe(0);
  });

  it("does not drop points enqueued while an upload is in flight", async () => {
    enqueueTrackPoints([pt(1)]);
    const upload = vi.fn().mockImplementation(async () => {
      enqueueTrackPoints([pt(9)]); // arrives mid-upload
    });
    const r = await flushTrackQueue(upload, { now: 0 });
    expect(r.outcome).toBe("ok");
    expect(r.remaining).toBe(1);
    expect(loadTrackQueue()[0]!.ts).toBe(pt(9).ts);
  });

  it("empty queue is a no-op", async () => {
    const upload = vi.fn();
    const r = await flushTrackQueue(upload);
    expect(r.outcome).toBe("skipped");
    expect(upload).not.toHaveBeenCalled();
  });
});
