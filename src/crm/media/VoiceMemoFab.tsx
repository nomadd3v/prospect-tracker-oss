// The one-tap field record button: a big thumb-reachable mic pinned
// bottom-right of the Canvass tab. Tapping opens the memo sheet NOT recording
// and with the mic closed; the sheet's big button starts it (no auto-record on open). Badge = captures still on the phone (amber) or memos ready to
// review (blue).
//
// The recorder hook lives HERE, not in the sheet, so a recording survives the
// sheet closing. Pre-roll (micPreroll.ts) is no longer armed: a warm mic
// switches Bluetooth audio into call mode.

import { useCallback, useEffect, useState } from "react";
import { Mic } from "lucide-react";
import { useQueueMineCount } from "../../hooks/useQueueMine";
import { mediaQueue, startMediaQueueAutoDrain } from "../../lib/mediaQueue";
import { fetchRecentVoiceMemos } from "../../lib/fieldMedia";
import { useVoiceRecorder, MIN_MEMO_MS, type FinishedMemo } from "../../hooks/useVoiceRecorder";
import { generateId } from "../../lib/uuid";
import { logUsage } from "../../lib/usageLog";
import { useToast } from "../../components/ui/Toast";
import VoiceMemoSheet from "./VoiceMemoSheet";

/** Floating record button that opens the voice memo sheet. */
export default function VoiceMemoFab() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const queued = useQueueMineCount();
  const [ready, setReady] = useState(0);

  const refreshReady = useCallback(() => {
    fetchRecentVoiceMemos()
      .then((rows) => setReady(rows.filter((r) => r.status === "transcribed").length))
      .catch(() => undefined);
  }, []);

  const onFinished = useCallback(async (m: FinishedMemo) => {
    // A quick tap-stop shouldn't upload an empty clip for the server to reject. Gate on
    // tap-relative duration — pre-roll padding is real audio, not padding
    // the rep can accidentally rely on to pass this check.
    if (m.tapDurationMs < MIN_MEMO_MS) {
      logUsage("action", "voice_memo_too_short", { sec: Math.round(m.tapDurationMs / 1000) });
      toast("info", "Too short to keep — hold on for at least 2 seconds");
      return;
    }
    const q = mediaQueue();
    try {
      await q.enqueue({
        id: generateId(),
        kind: "voice",
        mime: m.mime,
        bytes: m.blob.size,
        capturedAt: m.startedAt,
        durationMs: m.durationMs,
        fix: m.fix,
      }, m.blob);
      logUsage("action", "voice_memo_recorded", { gps: !!m.fix, sec: Math.round(m.durationMs / 1000) });
      toast("success", navigator.onLine === false
        ? "Memo saved on phone — uploads when you have signal"
        : "Memo saved — transcribing on the server");
      void q.drain();
    } catch (e) {
      toast("error", `Couldn't save memo: ${e instanceof Error ? e.message : e}`);
    }
  }, [toast]);

  const rec = useVoiceRecorder(onFinished);

  // No pre-roll: holding the mic open puts Bluetooth into hands-free (call)
  // mode on Android (Android). The mic opens only while recording;
  // still release any pair on unmount in case one was armed elsewhere.
  const { releasePreroll } = rec;
  useEffect(() => () => releasePreroll(), [releasePreroll]);

  useEffect(() => {
    startMediaQueueAutoDrain();
    refreshReady();
  }, [refreshReady]);

  function handleOpen() {
    // Mic stays closed until the sheet's record button is tapped.
    setOpen(true);
  }

  function handleClose() {
    // Closing the sheet mid-recording used to stop everything for free
    // because the hook unmounted with it. Now the hook outlives the sheet,
    // so stop it explicitly.
    rec.stop();
    setOpen(false);
    refreshReady();
  }

  return (
    <>
      <button
        onClick={handleOpen}
        aria-label="Record voice memo"
        data-testid="voice-memo-fab"
        className="fixed z-40 right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] w-[76px] h-[76px] rounded-full bg-danger hover:bg-danger-strong active:scale-95 text-danger-on shadow-[0_8px_30px_rgba(239,68,68,0.45)] flex flex-col items-center justify-center transition-transform"
      >
        <Mic size={32} />
        <span className="text-[10px] font-semibold leading-none mt-0.5">MEMO</span>
        {(queued > 0 || ready > 0) && (
          <span
            className={`absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1 rounded-full text-[11px] font-bold flex items-center justify-center border-2 border-page ${
              queued > 0 ? "bg-warn text-fg-strong" : "bg-accent text-warn-on"
            }`}
            title={queued > 0 ? `${queued} not uploaded yet` : `${ready} ready to review`}
          >
            {queued > 0 ? queued : ready}
          </span>
        )}
      </button>
      {open && <VoiceMemoSheet rec={rec} onClose={handleClose} />}
    </>
  );
}
