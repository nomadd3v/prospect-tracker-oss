// Tests for the voice recorder hook, including the pre-roll integration.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { StrictMode, useEffect, type ReactNode } from "react";
import { renderHook, act, configure } from "@testing-library/react";
import { useVoiceRecorder, MIN_MEMO_MS } from "./useVoiceRecorder";

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  stream: MediaStream;
  constructor(stream?: MediaStream) {
    this.stream = stream ?? ({ getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream);
    FakeRecorder.instances.push(this);
  }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["abc"], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let trackStops = 0;
let micGrantedBefore = false;

function makeStream() {
  return {
    getTracks: () => [{ stop: () => { trackStops++; } }],
    getAudioTracks: () => [{ readyState: "live", muted: false, stop: () => { trackStops++; } }],
  } as unknown as MediaStream;
}

beforeEach(() => {
  // Real StrictMode double-invokes effects (mount→unmount→mount) like the dev app.
  configure({ reactStrictMode: true });
  FakeRecorder.instances = [];
  trackStops = 0;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => makeStream()) },
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 33.58, longitude: -79.02, accuracy: 9 } } as GeolocationPosition) },
  });
  localStorage.clear();
  if (micGrantedBefore) localStorage.setItem("vt_mic_granted", "1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  configure({ reactStrictMode: false });
  micGrantedBefore = false;
  localStorage.clear();
});

const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;

describe("useVoiceRecorder", () => {
  it("one recorder even when start fires twice (double tap)", async () => {
    const done = vi.fn();
    const { result } = renderHook(() => useVoiceRecorder(done), { wrapper: strict });
    await act(async () => { void result.current.start(); void result.current.start(); });
    expect(FakeRecorder.instances).toHaveLength(1);
  });

  it("StrictMode mount→unmount→mount autoStart records once and releases the orphan mic", async () => {
    const done = vi.fn();
    function useAuto() {
      const r = useVoiceRecorder(done);
      return r;
    }
    const { result, unmount } = renderHook(useAuto, { wrapper: strict });
    await act(async () => { await result.current.start(); });
    expect(FakeRecorder.instances.filter((r) => r.state === "recording")).toHaveLength(1);
    await act(async () => { result.current.stop(); await Promise.resolve(); await Promise.resolve(); });
    expect(done).toHaveBeenCalledTimes(1);
    const memo = done.mock.calls[0][0];
    expect(memo.fix).toMatchObject({ lat: 33.58, lng: -79.02 });
    expect(typeof memo.startedAt).toBe("string");
    expect(result.current.state).toBe("idle");
    unmount();
  });

  it("autoStart effect under StrictMode (the sheet's one-tap path) runs exactly one recorder", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await gate;
      return { getTracks: () => [{ stop: () => { trackStops++; } }], getAudioTracks: () => [{ readyState: "live", muted: false, stop: () => {} }] };
    });
    function useAuto() {
      const r = useVoiceRecorder(vi.fn());
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => { void r.start(); }, []);
      return r;
    }
    renderHook(useAuto, { wrapper: strict });
    await act(async () => { release(); await gate; await new Promise((r) => setTimeout(r, 0)); });
    expect(FakeRecorder.instances).toHaveLength(1);
    const calls = (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mock.calls.length;
    // StrictMode re-ran the effect: two mic requests, one recorder, the orphan released.
    expect(calls).toBe(2);
    expect(trackStops).toBe(1);
  });

  it("cold path: getUserMedia is called before GPS is kicked off", async () => {
    const order: string[] = [];
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("mic");
      return makeStream();
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          order.push("gps");
          ok({ coords: { latitude: 33.58, longitude: -79.02, accuracy: 9 } } as GeolocationPosition);
        },
      },
    });
    const done = vi.fn();
    const { result } = renderHook(() => useVoiceRecorder(done));
    await act(async () => { await result.current.start(); });
    expect(order).toEqual(["mic", "gps"]);
  });

  it("guard: a live-but-muted track surfaces an error ~300ms after a successful start()", async () => {
    vi.useFakeTimers();
    try {
      (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
        getTracks: () => [{ stop: () => { trackStops++; } }],
        getAudioTracks: () => [{ readyState: "live", muted: true, stop: () => {} }],
      }));
      const done = vi.fn();
      const { result } = renderHook(() => useVoiceRecorder(done));
      await act(async () => { await result.current.start(); });
      expect(result.current.state).toBe("recording");
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(result.current.state).toBe("error");
      expect(result.current.error).toMatch(/Mic didn't start/);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("pre-roll integration", () => {
    beforeEach(() => {
      micGrantedBefore = true;
      localStorage.setItem("vt_mic_granted", "1");
    });

    it("warm path: once a pre-roll slot is mature, start() claims it instead of calling getUserMedia again", async () => {
      vi.useFakeTimers();
      try {
        const done = vi.fn();
        const { result } = renderHook(() => useVoiceRecorder(done));
        act(() => { result.current.armPreroll(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1_300); });
        const gum = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
        const callsBeforeTap = gum.mock.calls.length;
        await act(async () => { await result.current.start(); });
        expect(gum.mock.calls.length).toBe(callsBeforeTap); // no new mic request on tap
        expect(result.current.state).toBe("recording");
      } finally {
        vi.useRealTimers();
      }
    });

    it("the reported clip duration is longer than the tap-relative duration when pre-roll was used", async () => {
      vi.useFakeTimers();
      try {
        const done = vi.fn();
        const { result } = renderHook(() => useVoiceRecorder(done));
        act(() => { result.current.armPreroll(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1_300); });
        await act(async () => { await result.current.start(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(2_500); });
        act(() => { result.current.stop(); });
        await act(async () => { await Promise.resolve(); await Promise.resolve(); });
        expect(done).toHaveBeenCalledTimes(1);
        const memo = done.mock.calls[0][0];
        expect(memo.durationMs).toBeGreaterThan(memo.tapDurationMs);
        expect(memo.tapDurationMs).toBeGreaterThanOrEqual(MIN_MEMO_MS);
      } finally {
        vi.useRealTimers();
      }
    });

    it("without armPreroll(), start() still falls back to the cold path", async () => {
      const done = vi.fn();
      const { result } = renderHook(() => useVoiceRecorder(done));
      await act(async () => { await result.current.start(); });
      expect(result.current.state).toBe("recording");
      expect((navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    });
  });
});
