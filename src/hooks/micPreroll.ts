// Mic pre-roll: keeps the microphone warm so the first moments of a voice memo are not clipped.
//
// Opening the mic costs real wall-clock time on Android (permission check +
// getUserMedia + encoder warm-up) that no tap-handler reordering can fully
// hide. Instead of racing that latency at tap time, the Canvass FAB keeps
// the mic warm with a STAGGERED PAIR of short recorders sharing one
// MediaStream: each runs for PREROLL_WINDOW_MS then restarts, offset from
// its partner by half that window, so one is always "mature" (aged
// HALF_MS..WINDOW_MS) while the other is "young" (aged 0..HALF_MS). On
// claim() the mature one keeps running and becomes the real recording (its
// already-buffered chunks ARE the pre-roll); the young one is discarded.
//
// Why not one long-running recorder with a sliding window of chunks, or two
// recorders spliced end-to-end? WebM/Opus puts the EBML/Tracks header only
// in the FIRST chunk a MediaRecorder instance ever emits — later chunks
// from that SAME instance are fine (that's how the real recording already
// timeslices), but gluing recorder A's tail chunks onto recorder B's head
// chunk drops a second header mid-file, which most demuxers (and
// faster-whisper's decoder) will not parse. A single long-lived recorder
// avoids splicing but then has no natural bound: left armed while the rep
// just has the Canvass tab open, it would capture whatever conversation was
// happening the ENTIRE time, not just the ~1-2s right before they chose to
// record — a real privacy problem (recording a third party without a tap),
// not just a buffer-size tuning question. The staggered pair bounds
// exposure to one PREROLL_WINDOW_MS-wide recorder at a time and never
// splices two encoder outputs together.

export const PREROLL_WINDOW_MS = 2400;
export const PREROLL_HALF_MS = PREROLL_WINDOW_MS / 2; // 1200 — matches the field-reported ~1s clip
const IDLE_RELEASE_MS = 60_000;
const SLOT_TIMESLICE_MS = 200;

export interface ClaimedPreroll {
  recorder: MediaRecorder;
  chunks: Blob[];
  mime: string;
  startedMs: number;
}

interface Slot {
  recorder: MediaRecorder;
  chunks: Blob[];
  startedMs: number;
  timer: ReturnType<typeof setTimeout>;
}

export interface PrerollDeps {
  openStream: () => Promise<MediaStream>;
  newRecorder: (stream: MediaStream) => MediaRecorder;
  now?: () => number;
}

/**
 * Pick the staggered slot that's old enough to carry a real pre-roll but
 * not so old it's about to restart. Exported standalone (no MediaRecorder
 * needed) so the selection rule itself is unit-testable.
 */
export function pickMatureSlot<T extends { startedMs: number }>(
  slots: ReadonlyArray<T | null>,
  nowMs: number,
): T | null {
  const mature = slots.filter((s): s is T => !!s && nowMs - s.startedMs >= PREROLL_HALF_MS);
  if (mature.length === 0) return null;
  // Both can briefly qualify right at the handover instant; keep the elder
  // (more buffered audio, further from its own restart).
  return mature.reduce((a, b) => (a.startedMs <= b.startedMs ? a : b));
}

export function createMicPreroll(deps: PrerollDeps) {
  const now = deps.now ?? Date.now;
  let stream: MediaStream | null = null;
  let slotA: Slot | null = null;
  let slotB: Slot | null = null;
  let arming: Promise<void> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  function clearIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }
  function scheduleIdle() {
    clearIdle();
    idleTimer = setTimeout(release, IDLE_RELEASE_MS);
  }

  function killSlot(s: Slot | null) {
    if (!s) return;
    clearTimeout(s.timer);
    s.recorder.ondataavailable = null;
    s.recorder.onstop = null;
    try {
      if (s.recorder.state !== "inactive") s.recorder.stop();
    } catch {
      /* already stopped */
    }
  }

  function spawnSlot(which: "A" | "B") {
    if (!stream) return;
    const rec = deps.newRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    const startedMs = now();
    rec.start(SLOT_TIMESLICE_MS);
    const timer = setTimeout(() => restart(which), PREROLL_WINDOW_MS);
    const slot: Slot = { recorder: rec, chunks, startedMs, timer };
    if (which === "A") slotA = slot;
    else slotB = slot;
  }

  function restart(which: "A" | "B") {
    if (!stream) return;
    killSlot(which === "A" ? slotA : slotB);
    spawnSlot(which);
  }

  async function arm(): Promise<void> {
    if (stream || arming) return arming ?? undefined;
    arming = (async () => {
      try {
        stream = await deps.openStream();
        spawnSlot("A");
        setTimeout(() => {
          if (stream) spawnSlot("B");
        }, PREROLL_HALF_MS);
        scheduleIdle();
      } finally {
        arming = null;
      }
    })();
    return arming;
  }

  function release(): void {
    clearIdle();
    killSlot(slotA);
    slotA = null;
    killSlot(slotB);
    slotB = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  /** Hands off the mature slot's live recorder to a real recording session.
   *  The caller must immediately take over ondataavailable/onstop. Returns
   *  null (and fully releases) when neither slot is mature yet — the caller
   *  should fall back to opening the mic fresh. */
  function claim(): ClaimedPreroll | null {
    clearIdle();
    const chosen = pickMatureSlot([slotA, slotB], now());
    if (!chosen) {
      release();
      return null;
    }
    killSlot(chosen === slotA ? slotB : slotA);
    slotA = null;
    slotB = null;
    clearTimeout(chosen.timer);
    stream = null; // ownership of the MediaStream transfers to the caller
    return {
      recorder: chosen.recorder,
      chunks: [...chosen.chunks],
      mime: chosen.recorder.mimeType,
      startedMs: chosen.startedMs,
    };
  }

  return {
    arm,
    release,
    claim,
    get armed() {
      return stream !== null;
    },
  };
}

export type MicPreroll = ReturnType<typeof createMicPreroll>;
