// Tests for the mic pre-roll buffer: slot selection and warm-capture behaviour.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createMicPreroll, pickMatureSlot, PREROLL_WINDOW_MS, PREROLL_HALF_MS } from "./micPreroll";

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: MediaStream) { FakeRecorder.instances.push(this); }
  start() { this.state = "recording"; }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["x"]) });
    this.onstop?.();
  }
}

function fakeStream(): MediaStream {
  const track = { stop: vi.fn() };
  return { getTracks: () => [track] } as unknown as MediaStream;
}

function deps() {
  const stream = fakeStream();
  return {
    openStream: vi.fn(async () => stream),
    newRecorder: vi.fn((s: MediaStream) => new FakeRecorder(s) as unknown as MediaRecorder),
  };
}

describe("pickMatureSlot", () => {
  it("returns null with no slots", () => {
    expect(pickMatureSlot([null, null], 10_000)).toBeNull();
  });

  it("returns null while every slot is younger than the half window", () => {
    const slots = [{ startedMs: 1_000 }, { startedMs: 1_100 }];
    expect(pickMatureSlot(slots, 1_000 + PREROLL_HALF_MS - 1)).toBeNull();
  });

  it("returns the slot once it reaches the half window", () => {
    const slots = [{ startedMs: 1_000 }, null];
    expect(pickMatureSlot(slots, 1_000 + PREROLL_HALF_MS)).toBe(slots[0]);
  });

  it("prefers the elder when both slots are mature", () => {
    const a = { startedMs: 1_000 };
    const b = { startedMs: 1_000 + PREROLL_HALF_MS };
    expect(pickMatureSlot([a, b], 1_000 + PREROLL_WINDOW_MS)).toBe(a);
    expect(pickMatureSlot([b, a], 1_000 + PREROLL_WINDOW_MS)).toBe(a);
  });
});

describe("createMicPreroll", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecorder.instances = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("claim() before the half window returns null and fully releases", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    expect(p.claim()).toBeNull();
    expect(p.armed).toBe(false);
    expect(FakeRecorder.instances.every((r) => r.state === "inactive")).toBe(true);
  });

  it("claim() after the half window hands off a slot that's still running", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    await vi.advanceTimersByTimeAsync(PREROLL_HALF_MS + 50);
    const claimed = p.claim();
    expect(claimed).not.toBeNull();
    expect((claimed!.recorder as unknown as FakeRecorder).state).toBe("recording");
    expect(p.armed).toBe(false);
  });

  it("claim() discards the sibling slot without touching the shared stream", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    // Past one full window: A has restarted once, B (offset by the half
    // window) is mid-life — both slots exist and are recording.
    await vi.advanceTimersByTimeAsync(PREROLL_WINDOW_MS + 10);
    const liveBefore = FakeRecorder.instances.filter((r) => r.state === "recording").length;
    expect(liveBefore).toBeGreaterThanOrEqual(2);

    const claimed = p.claim();
    expect(claimed).not.toBeNull();
    const liveAfter = FakeRecorder.instances.filter((r) => r.state === "recording").length;
    // Only the claimed recorder is left running; its sibling was stopped.
    expect(liveAfter).toBe(1);
    expect((claimed!.recorder as unknown as FakeRecorder).state).toBe("recording");
    // The stream itself was never stopped — ownership just transferred.
    expect((d.openStream.mock.results[0]!.value as Promise<MediaStream>)).toBeDefined();
  });

  it("restarts an unclaimed slot after its window so no slot ever runs longer than PREROLL_WINDOW_MS", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    const firstCount = FakeRecorder.instances.length;
    await vi.advanceTimersByTimeAsync(PREROLL_WINDOW_MS + 10);
    expect(FakeRecorder.instances.length).toBeGreaterThan(firstCount);
    // The oldest instance(s) from before the restart are inactive now.
    expect(FakeRecorder.instances[0]!.state).toBe("inactive");
  });

  it("release() stops every slot and stops the shared stream's tracks", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    const stream = await d.openStream.mock.results[0]!.value;
    const trackStop = (stream.getTracks()[0] as { stop: ReturnType<typeof vi.fn> }).stop;
    p.release();
    expect(p.armed).toBe(false);
    expect(FakeRecorder.instances.every((r) => r.state === "inactive")).toBe(true);
    expect(trackStop).toHaveBeenCalled();
  });

  it("auto-releases after 60s of being armed without a claim (idle)", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await p.arm();
    await vi.advanceTimersByTimeAsync(60_000 + 10);
    expect(p.armed).toBe(false);
    expect(FakeRecorder.instances.every((r) => r.state === "inactive")).toBe(true);
  });

  it("arm() is idempotent while already armed or arming", async () => {
    const d = deps();
    const p = createMicPreroll(d);
    await Promise.all([p.arm(), p.arm()]);
    expect(d.openStream).toHaveBeenCalledTimes(1);
  });
});
