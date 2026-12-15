// Owner-only bug-report flag. Hidden until /api/fab says it is switched on
// (Neuron > Review > Apps). Tap the flag, tap up to four elements (A-D), then
// write the report. Escape or Cancel at any stage leaves nothing behind.
import { useCallback, useEffect, useRef, useState } from "react";
import { Flag } from "lucide-react";
import {
  FAB_POLL_MS,
  MAX_PICKS,
  describeElement,
  fetchFabEnabled,
  pickLetter,
  pickTarget,
  readCachedEnabled,
  sendReport,
} from "../../lib/fab";

type Stage = "idle" | "pick" | "write";

// The flag is draggable (it must never sit on something you need): it snaps to the
// nearer side edge and remembers where it was left, per device.
const POS_KEY = "bb-fab-pos";
const FLAG = 36;
const EDGE = 6;
const DRAG_START_PX = 6;
interface FlagPos {
  readonly side: "left" | "right";
  /** Centre height as a fraction of the viewport. */
  readonly y: number;
}
const DEFAULT_POS: FlagPos = { side: "right", y: 0.78 };
function readPos(): FlagPos {
  try {
    const v = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as Partial<FlagPos> | null;
    if (v && (v.side === "left" || v.side === "right") && typeof v.y === "number" && v.y >= 0 && v.y <= 1) {
      return { side: v.side, y: v.y };
    }
  } catch {
    /* unreadable: default */
  }
  return DEFAULT_POS;
}
const clampY = (y: number) => Math.min(0.9, Math.max(0.08, y));
/** Generic containers add nothing for a reader: show just the words. The filed label keeps the tag. */
const friendly = (label: string) => label.replace(/^(div|span|p|li|tr|label|h[1-6]|section|article): /, "");
interface Pick {
  readonly el: Element;
  readonly label: string;
}

export default function FabButton() {
  const [enabled, setEnabled] = useState<boolean | null>(readCachedEnabled);
  const [stage, setStage] = useState<Stage>("idle");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [, setTick] = useState(0);
  const [pos, setPos] = useState<FlagPos>(readPos);
  const [dragXY, setDragXY] = useState<{ x: number; y: number } | null>(null);
  const [barAtTop, setBarAtTop] = useState(false);
  const drag = useRef<{ id: number; x0: number; y0: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const onFlagDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onFlagMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START_PX) return;
    d.moved = true;
    setDragXY({ x: e.clientX, y: e.clientY });
  };
  const onFlagUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    setDragXY(null);
    if (!d || d.id !== e.pointerId || !d.moved) return;
    suppressClick.current = true; // the click that follows a drag must not open pick mode
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 60);
    const next: FlagPos = {
      side: e.clientX < window.innerWidth / 2 ? "left" : "right",
      y: clampY(e.clientY / Math.max(1, window.innerHeight)),
    };
    setPos(next);
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: position lasts for this visit */
    }
  };
  const flagStyle: React.CSSProperties = dragXY
    ? { left: dragXY.x - FLAG / 2, top: dragXY.y - FLAG / 2, touchAction: "none" }
    : {
        [pos.side]: `calc(var(${pos.side === "left" ? "--sal" : "--sar"}, 0px) + ${EDGE}px)`,
        top: `calc(${(pos.y * 100).toFixed(2)}% - ${FLAG / 2}px)`,
        touchAction: "none",
      };
  const picksRef = useRef<Pick[]>([]);
  useEffect(() => {
    picksRef.current = picks;
  }, [picks]);

  const reset = useCallback(() => {
    setStage("idle");
    setPicks([]);
    setText("");
    setError(null);
    setBusy(false);
  }, []);

  // Features: on start, on foreground, every ~5 minutes.
  useEffect(() => {
    let alive = true;
    const ask = () => {
      void fetchFabEnabled().then((v) => {
        if (!alive || v === null) return;
        setEnabled(v);
        if (!v) reset(); // switched off remotely mid-report: leave nothing behind
      });
    };
    ask();
    const t = window.setInterval(ask, FAB_POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") ask();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reset]);

  // Escape cancels at any stage.
  useEffect(() => {
    if (stage === "idle") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, reset]);

  // Pick mode: capture taps before the app sees them.
  useEffect(() => {
    if (stage !== "pick") return;
    const onClick = (e: Event) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest("[data-fab-ui]")) return;
      e.preventDefault();
      e.stopPropagation();
      const el = pickTarget(t);
      const cur = picksRef.current;
      if (cur.some((p) => p.el === el)) {
        setPicks(cur.filter((p) => p.el !== el));
      } else if (cur.length < MAX_PICKS) {
        setPicks([...cur, { el, label: describeElement(el) }]);
      }
    };
    const rerender = () => setTick((n) => n + 1);
    document.addEventListener("click", onClick, true);
    window.addEventListener("scroll", rerender, true);
    window.addEventListener("resize", rerender);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("scroll", rerender, true);
      window.removeEventListener("resize", rerender);
    };
  }, [stage]);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 2500);
    return () => window.clearTimeout(t);
  }, [done]);

  const send = async () => {
    if (busy || text.trim() === "") return;
    setBusy(true);
    setError(null);
    const r = await sendReport(text, picks);
    if (r.ok) {
      reset();
      setDone(true);
    } else {
      setBusy(false);
      setError(r.reason); // text and picks are kept
    }
  };

  if (enabled !== true) return null;

  return (
    <div data-fab-ui>
      {stage === "idle" && (
        <button
          type="button"
          aria-label="Report a problem"
          title="Report a problem (drag to move)"
          onClick={() => {
            if (!suppressClick.current) setStage("pick");
          }}
          onPointerDown={onFlagDown}
          onPointerMove={onFlagMove}
          onPointerUp={onFlagUp}
          onPointerCancel={onFlagUp}
          className={`fixed z-[60] flex h-9 w-9 select-none items-center justify-center rounded-full border border-line bg-surface text-fg-muted shadow ${dragXY ? "opacity-100" : "opacity-60 active:opacity-100"}`}
          style={flagStyle}
          data-testid="fab-flag"
        >
          <Flag className="h-4 w-4" />
        </button>
      )}

      {stage !== "idle" && (
        <div className="pointer-events-none fixed inset-0 z-[60]" aria-hidden="true">
          {picks.map((p, i) => {
            if (!p.el.isConnected) return null;
            const r = p.el.getBoundingClientRect();
            return (
              <div
                key={i}
                className="absolute rounded border-2 border-accent"
                style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
              >
                <span className="absolute -left-0.5 -top-5 rounded bg-accent px-1.5 text-xs font-bold text-accent-on">
                  {pickLetter(i)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {stage === "pick" && (
        <div
          className="fixed inset-x-0 z-[61] flex justify-center px-3"
          style={barAtTop ? { top: "calc(var(--sat, 0px) + 8px)" } : { bottom: "calc(var(--sab, 0px) + 76px)" }}
          data-testid="fab-pick-bar"
        >
          <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-fg shadow-lg">
            <span>Tap up to {MAX_PICKS} things ({picks.length} picked)</span>
            <button type="button" className="rounded bg-accent px-2 py-1 font-medium text-accent-on" onClick={() => setStage("write")} data-testid="fab-next">
              Next
            </button>
            <button type="button" className="rounded px-2 py-1 text-fg-muted" onClick={reset} data-testid="fab-cancel-pick">
              Cancel
            </button>
            <button
              type="button"
              aria-label={barAtTop ? "Move this bar to the bottom" : "Move this bar to the top"}
              title="Move this bar out of the way"
              className="rounded px-2 py-1 text-fg-muted"
              onClick={() => setBarAtTop((v) => !v)}
              data-testid="fab-bar-flip"
            >
              {barAtTop ? "↓" : "↑"}
            </button>
          </div>
        </div>
      )}

      {stage === "write" && (
        <div className="fixed inset-0 z-[61] flex items-end justify-center bg-scrim sm:items-center" data-testid="fab-sheet">
          <div
            className="w-full max-w-md rounded-t-xl border border-line bg-surface p-4 shadow-xl sm:rounded-xl"
            style={{ paddingBottom: "calc(var(--sab, 0px) + 16px)" }}
          >
            <p className="mb-1 text-sm font-medium text-fg">Report a problem</p>
            {picks.length > 0 && (
              <ul className="mb-2 text-xs text-fg-muted">
                {picks.map((p, i) => (
                  <li key={i} className="truncate">
                    {pickLetter(i)}: {friendly(p.label)}
                  </li>
                ))}
              </ul>
            )}
            <textarea
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder="What is wrong?"
              className="w-full rounded border border-line bg-page p-2 text-sm text-fg"
              data-testid="fab-text"
            />
            {error && (
              <p role="alert" className="mt-2 text-xs text-danger-fg" data-testid="fab-error">
                {error} Your text is kept.
              </p>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="rounded px-3 py-1.5 text-sm text-fg-muted" onClick={reset} data-testid="fab-cancel">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || text.trim() === ""}
                className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-on disabled:opacity-50"
                onClick={() => void send()}
                data-testid="fab-send"
              >
                {busy ? "Sending..." : "Send"}
              </button>
            </div>
          </div>
        </div>
      )}

      {done && (
        <div
          role="status"
          className="fixed inset-x-0 z-[61] flex justify-center"
          style={{ bottom: "calc(var(--sab, 0px) + 72px)" }}
          data-testid="fab-done"
        >
          <span className="rounded-full bg-ok px-3 py-1.5 text-xs font-medium text-ok-on shadow">Report sent</span>
        </div>
      )}
    </div>
  );
}
