// useVoiceRecorder — MediaRecorder capture for field voice memos.
//
// The START moment is the memo's timestamp (like Plaud's start_at), so the
// stop-match keys on where the rep was when they began talking. GPS is
// requested concurrently and never blocks the recording.
//
// Android WebView: the RECORD_AUDIO runtime permission is requested by
// Capacitor's BridgeWebChromeClient when getUserMedia runs. Recording keeps the
// screen awake (Wake Lock) because a WebView pauses capture when backgrounded.
//
// Pre-roll (field bug: first ~1s of a memo was clipped while the UI/GPS
// settled): the Canvass FAB keeps a staggered pair of short recorders warm
// (see micPreroll.ts) whenever the mic has already been granted once. On
// tap, start() claims whichever one is "mature" and keeps recording on it —
// no new getUserMedia round trip, no encoder warm-up, nothing clipped. If
// neither is mature yet (first-ever use, or the pre-roll was never armed)
// it falls back to the original cold-start path below.

import { useCallback, useEffect, useRef, useState } from "react";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { captureFix, type GeoFix } from "../lib/fieldMedia";
import { createMicPreroll, type MicPreroll } from "./micPreroll";

/** 10 min ≈ well under /api/extract's 20k-char transcript cap. */
export const MAX_MEMO_MS = 10 * 60_000;
/** Shorter captures are discarded (an open-the-sheet-then-stop tap). Measured
 *  tap-relative (FinishedMemo.tapDurationMs), NOT against the full clip —
 *  pre-roll padding would otherwise let a near-instant tap-stop slip past. */
export const MIN_MEMO_MS = 2_000;
const BITRATE = 24_000;
/** Once the mic has been granted once, it's safe to warm it on the Canvass
 *  tab without surprising the rep with a permission dialog out of nowhere. */
const MIC_GRANTED_KEY = "vt_mic_granted";
/** If the recorder isn't actually running this long after a successful
 *  start(), something's wrong (stream died, track muted) — tell the rep
 *  instead of silently sitting on a dead/empty clip. Scheduled only AFTER
 *  getUserMedia has already resolved, so it never fires while an Android
 *  permission dialog is still up. */
const START_GUARD_MS = 300;

async function triggerHaptic() {
  try {
    await Haptics.impact({ style: ImpactStyle.Medium });
  } catch {
    /* web / no haptics plugin on this platform — not fatal */
  }
}

function markMicGranted() {
  try {
    localStorage.setItem(MIC_GRANTED_KEY, "1");
  } catch {
    /* storage unavailable — pre-roll just stays off, cold path still works */
  }
}

function micGrantedBefore(): boolean {
  try {
    return localStorage.getItem(MIC_GRANTED_KEY) === "1";
  } catch {
    return false;
  }
}

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

/** First container the WebView can record; Android Chrome = webm/opus. */
export function pickAudioMime(isSupported: (m: string) => boolean): string {
  const prefs = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4", "audio/aac"];
  return prefs.find((m) => {
    try { return isSupported(m); } catch { return false; }
  }) ?? "";
}

function newMediaRecorder(stream: MediaStream): MediaRecorder {
  const mime = pickAudioMime((m) => MediaRecorder.isTypeSupported(m));
  return new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    audioBitsPerSecond: BITRATE,
  });
}

export interface FinishedMemo {
  blob: Blob;
  mime: string;
  startedAt: string;
  /** Full clip length, including any pre-roll audio prepended ahead of the tap. */
  durationMs: number;
  /** Time actually held recording since the tap — use this for the
   *  MIN_MEMO_MS / "too short" decision so pre-roll padding can't make a
   *  near-instant tap-stop look like a real memo. */
  tapDurationMs: number;
  fix: GeoFix | null;
}

export type RecorderState = "idle" | "starting" | "recording" | "error";

export function useVoiceRecorder(onFinished: (memo: FinishedMemo) => void) {
  const [state, setState] = useState<RecorderState>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef<{ iso: string; ms: number } | null>(null);
  const tapRef = useRef<number>(0);
  const fixPromiseRef = useRef<Promise<GeoFix | null> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const prerollRef = useRef<MicPreroll | null>(null);
  // Synchronous single-flight guard: React state lags, and StrictMode / a double
  // tap would otherwise start two recorders (two timers, two mic streams).
  const activeRef = useRef(false);
  const mountedRef = useRef(true);
  // Bumped by every start and by unmount; a start whose getUserMedia resolves
  // after its generation moved on releases the mic instead of recording
  // (StrictMode's mount→unmount→mount would otherwise run two recorders).
  const genRef = useRef(0);
  const finishedRef = useRef(onFinished);
  useEffect(() => { finishedRef.current = onFinished; }, [onFinished]);

  function getPreroll(): MicPreroll {
    if (!prerollRef.current) {
      prerollRef.current = createMicPreroll({
        openStream: () => navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS),
        newRecorder: newMediaRecorder,
      });
    }
    return prerollRef.current;
  }

  const cleanup = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void wakeRef.current?.release().catch(() => undefined);
    wakeRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
      // Unmount mid-recording: stop so the data is flushed through onstop.
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
      else if (!recRef.current) { cleanup(); activeRef.current = false; }
      // Leaving the Canvass tab: don't leave a warm pre-roll pair running.
      prerollRef.current?.release();
    };
  }, [cleanup]);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, []);

  const armPreroll = useCallback(() => {
    if (!micGrantedBefore()) return; // first-ever use always goes through the cold path
    void getPreroll().arm();
  }, []);

  const releasePreroll = useCallback(() => {
    prerollRef.current?.release();
  }, []);

  const scheduleStartGuard = useCallback((gen: number) => {
    setTimeout(() => {
      if (gen !== genRef.current) return; // superseded by a later start/unmount
      const rec = recRef.current;
      const track = streamRef.current?.getAudioTracks?.()[0];
      const trackOk = !!track && track.readyState === "live" && !track.muted;
      if (!rec || rec.state !== "recording" || !trackOk) {
        // Detach the handlers FIRST: a plain rec.stop() would run through the
        // normal onstop finalize path (which ends in setState("idle") and may
        // still try to persist whatever little audio it has) and silently
        // clobber the error we're about to show. This aborts the broken
        // recording directly instead.
        if (rec) {
          rec.ondataavailable = null;
          rec.onstop = null;
          try { if (rec.state !== "inactive") rec.stop(); } catch { /* already stopped */ }
        }
        cleanup();
        recRef.current = null;
        chunksRef.current = [];
        activeRef.current = false;
        setState("error");
        setError("Mic didn't start — try again");
      }
    }, START_GUARD_MS);
  }, [cleanup]);

  const start = useCallback(async () => {
    if (activeRef.current) return;
    activeRef.current = true;
    const gen = ++genRef.current;
    const tapMs = Date.now();
    tapRef.current = tapMs;
    setError(null);
    setFix(null);
    setElapsedMs(0);
    setState("starting");

    const makeOnStop = (rec: MediaRecorder, fallbackMime: string) => async () => {
      const started = startedRef.current ?? { iso: new Date(tapMs).toISOString(), ms: tapMs };
      const durationMs = Date.now() - started.ms;
      const tapDurationMs = Date.now() - tapRef.current;
      const type = rec.mimeType || fallbackMime || "audio/webm";
      const blob = new Blob(chunksRef.current, { type });
      chunksRef.current = [];
      cleanup();
      recRef.current = null;
      activeRef.current = false;
      setState("idle");
      const gotFix = await (fixPromiseRef.current ?? Promise.resolve(null));
      if (blob.size > 0) {
        finishedRef.current({ blob, mime: type, startedAt: started.iso, durationMs, tapDurationMs, fix: gotFix });
      }
    };

    // Warm path: a staggered pre-roll recorder is already mature — hand it
    // off and keep recording on it. No getUserMedia, no encoder warm-up.
    const claimed = getPreroll().claim();
    if (claimed) {
      if (!mountedRef.current || gen !== genRef.current) {
        claimed.recorder.ondataavailable = null;
        claimed.recorder.onstop = null;
        try { if (claimed.recorder.state !== "inactive") claimed.recorder.stop(); } catch { /* already stopped */ }
        claimed.recorder.stream?.getTracks().forEach((t) => t.stop());
        if (gen === genRef.current) activeRef.current = false;
        return;
      }
      const startedMs = claimed.startedMs;
      startedRef.current = { iso: new Date(startedMs).toISOString(), ms: startedMs };
      const fixP = captureFix();
      fixPromiseRef.current = fixP;
      void fixP.then((f) => setFix(f));

      const rec = claimed.recorder;
      chunksRef.current = claimed.chunks;
      streamRef.current = rec.stream ?? null;
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = makeOnStop(rec, claimed.mime);
      recRef.current = rec;
      setState("recording");
      void triggerHaptic();
      tickRef.current = setInterval(() => {
        setElapsedMs(Date.now() - tapMs);
        if (Date.now() - startedMs >= MAX_MEMO_MS) rec.stop();
      }, 250);
      const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
      if (wl) wakeRef.current = await wl.request("screen").catch(() => null);
      scheduleStartGuard(gen);
      return;
    }

    // Cold path: no mature pre-roll yet. Mic first — getUserMedia is kicked
    // off before GPS and is the only await before the recorder starts.
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      activeRef.current = false;
      setState("error");
      setError("Recording isn't supported on this device");
      return;
    }
    startedRef.current = { iso: new Date(tapMs).toISOString(), ms: tapMs };
    const streamP = navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    const fixP = captureFix();
    fixPromiseRef.current = fixP;
    void fixP.then((f) => setFix(f));
    try {
      const stream = await streamP;
      markMicGranted();
      if (!mountedRef.current || gen !== genRef.current) {
        // Closed while the permission prompt was up — release the mic.
        stream.getTracks().forEach((t) => t.stop());
        if (gen === genRef.current) activeRef.current = false;
        return;
      }
      streamRef.current = stream;
      const rec = newMediaRecorder(stream);
      const mime = rec.mimeType;
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = makeOnStop(rec, mime);
      recRef.current = rec;
      rec.start(1000); // 1 s timeslices: a crash loses at most a second
      setState("recording");
      void triggerHaptic();
      tickRef.current = setInterval(() => {
        const ms = Date.now() - tapMs;
        setElapsedMs(ms);
        if (ms >= MAX_MEMO_MS) rec.stop();
      }, 250);
      const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
      if (wl) wakeRef.current = await wl.request("screen").catch(() => null);
      scheduleStartGuard(gen);
    } catch (e) {
      cleanup();
      activeRef.current = false;
      setState("error");
      const name = e instanceof Error ? e.name : "";
      setError(
        name === "NotAllowedError"
          ? "Microphone permission denied — allow it in Android Settings → Apps → Prospect Tracker"
          : e instanceof Error ? e.message : "Couldn't start recording",
      );
    }
  }, [cleanup, scheduleStartGuard]);

  return { state, elapsedMs, fix, error, start, stop, armPreroll, releasePreroll };
}

export type VoiceRecorderApi = ReturnType<typeof useVoiceRecorder>;
