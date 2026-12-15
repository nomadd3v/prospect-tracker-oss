// Weekday auto-arm prompt: on app open Mon–Fri 08:00–18:59 ET with tracking
// OFF, ask once per ET day whether to start. Never enables silently — the rep
// taps Start. Declines are logged so a day with no data has a recorded reason.

import { useEffect, useState } from "react";
import { MapPin, X } from "lucide-react";
import { useTracking } from "../../store/TrackingContext";
import { shouldPromptAutoArm } from "../../lib/trackingHealth";
import { logTrackingStatus } from "../../lib/trackingStatus";

export const AUTO_ARM_PROMPTED_KEY = "bb-tracking-autoarm-prompted";

function readPrompted(): string | null {
  try {
    return localStorage.getItem(AUTO_ARM_PROMPTED_KEY);
  } catch {
    return null;
  }
}

function writePrompted(date: string): void {
  try {
    localStorage.setItem(AUTO_ARM_PROMPTED_KEY, date);
  } catch {
    /* ignore */
  }
}

/** Prompt offering to start tracking automatically when the rep begins moving. */
export default function AutoArmPrompt() {
  const { tracking, startTracking } = useTracking();
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState<string>("");

  useEffect(() => {
    const evaluate = () => {
      if (document.visibilityState !== "visible") return;
      const r = shouldPromptAutoArm({ tracking, lastPromptedDate: readPrompted() });
      if (r.prompt) {
        setToday(r.today);
        setOpen(true);
        writePrompted(r.today); // once per day, whether accepted or dismissed
        logTrackingStatus("auto-arm-prompted", { date: r.today });
      }
    };
    // Give mount-recovery a beat to flip `tracking` before we ask.
    const t = setTimeout(evaluate, 2_500);
    document.addEventListener("visibilitychange", evaluate);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", evaluate);
    };
  }, [tracking]);

  // Hide as soon as tracking comes on (mount-recovery or the Start button).
  if (!open || tracking) return null;

  return (
    <div
      className="fixed inset-x-3 bottom-20 z-50 rounded-xl border border-accent/30 bg-surface shadow-xl p-4"
      style={{ bottom: "calc(var(--sab, 0px) + 5rem)" }}
      role="dialog"
      aria-label="Start tracking for today?"
      data-testid="auto-arm-prompt"
    >
      <div className="flex items-start gap-3">
        <MapPin className="w-5 h-5 text-accent-fg mt-0.5" />
        <div className="flex-1">
          <p className="text-sm font-semibold text-fg-strong">Start route tracking for today?</p>
          <p className="text-xs text-fg-muted mt-0.5">
            It’s a field day and tracking is off. Mileage and visit stops only get recorded while it’s on.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => {
                setOpen(false);
                void startTracking();
              }}
              className="px-3 py-1.5 text-sm font-medium rounded-lg bg-ok hover:bg-ok-strong text-ok-on"
            >
              Start tracking
            </button>
            <button
              onClick={() => {
                setOpen(false);
                logTrackingStatus("auto-arm-declined", { date: today });
              }}
              className="px-3 py-1.5 text-sm font-medium rounded-lg bg-hover hover:bg-hover text-fg"
            >
              Not today
            </button>
          </div>
        </div>
        <button
          onClick={() => {
            setOpen(false);
            logTrackingStatus("auto-arm-declined", { date: today, via: "dismiss" });
          }}
          className="text-fg-subtle hover:text-fg-2"
          aria-label="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
