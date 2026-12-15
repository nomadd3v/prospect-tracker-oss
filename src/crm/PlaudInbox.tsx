// Plaud Inbox — reviews extracted-but-unconfirmed field visits that an
// agent run pulled from Plaud (via the MCP) and wrote to bb_prospect.plaud_drafts.
//
// Reads the pending drafts live and walks the rep through each one using the
// EXISTING TranscriptPanel review flow (match → confirm → write), preserving
// confirm-before-write. Each draft is keyed so the panel remounts per draft —
// that remount IS the per-draft state isolation (selected stop / open modal
// never bleed between drafts), do not "optimize" it away.
//
// Standalone-mountable: `onClose` is optional so the desk Inbox tab can embed
// this inline without a modal-close affordance. `variant` distinguishes "same-day" (default — only drafts
// recorded on the rep's LOCAL calendar day) from "backlog" (all pending
// regardless of age) — same plaud_drafts read either way, filtered client-side
// by `filterDraftsByVariant` (src/lib/plaudIngest.ts). Drafts with a null
// `recorded_at` are never hidden by the cutoff — they remain visible in both
// variants — since an agent run may not always populate the timestamp.
//
// `inline`: the desk Inbox tab embeds this
// component directly in the tab content area, not as a modal. `Shell`'s
// `fixed inset-0` overlay and the progress pill's `fixed top-3` positioning
// only make sense stacked on top of other surface chrome (field's modal
// usage from CanvassTab) — inline swaps both for in-flow equivalents so the
// component sits naturally inside the desk tab body instead of floating over
// the sidebar shell. TranscriptPanel's own internal chrome is untouched this
// phase; it renders fine inline as-is.

import { useState, useEffect, useCallback, useMemo } from "react";
import { Inbox, Loader2, CheckCircle2, X } from "lucide-react";
import TranscriptPanel from "./TranscriptPanel";
import { getSupabase, type PlaudDraftRow } from "../lib/supabase";
import { filterDraftsByVariant } from "../lib/plaudIngest";
import { enqueue } from "../lib/offlineQueue";
import { logUsage } from "../lib/usageLog";
import { useToast } from "../components/ui/Toast";

function Shell({
  children,
  onClose,
  inline,
}: {
  children: React.ReactNode;
  onClose?: () => void;
  inline?: boolean;
}) {
  if (inline) {
    return (
      <div className="bg-surface border border-line rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
            <Inbox size={18} className="text-accent-fg" /> Plaud Inbox
          </h3>
          {onClose && (
            <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
              <X size={18} />
            </button>
          )}
        </div>
        {children}
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
      <div className="bg-surface border border-line w-full sm:max-w-md sm:rounded-xl p-6 m-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
            <Inbox size={18} className="text-accent-fg" /> Plaud Inbox
          </h3>
          {onClose && (
            <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
              <X size={18} />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

export type PlaudInboxVariant = "same-day" | "backlog";

/** Inbox of pending recording drafts, reviewed one at a time through TranscriptPanel. */
export default function PlaudInbox({
  onClose,
  variant = "same-day",
  inline = false,
}: {
  onClose?: () => void;
  variant?: PlaudInboxVariant;
  /** Desk Inbox tab: render in-flow instead of as a fixed overlay modal. */
  inline?: boolean;
}) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<PlaudDraftRow[] | null>(null); // null = loading
  const [idx, setIdx] = useState(0);
  const visibleDrafts = useMemo(
    () => (drafts === null ? null : filterDraftsByVariant(drafts, variant)),
    [drafts, variant],
  );

  useEffect(() => {
    logUsage("action", "plaud_inbox_open");
    let cancelled = false;
    (async () => {
      const client = getSupabase();
      if (!client) {
        if (!cancelled) setDrafts([]);
        return;
      }
      const { data, error } = await client
        .from("plaud_drafts")
        .select("id, source_recording_id, recording_name, recorded_at, extraction")
        .eq("status", "pending")
        .order("recorded_at", { ascending: true });
      if (cancelled) return;
      if (error) {
        toast("error", "Couldn't load Plaud drafts");
        setDrafts([]);
        return;
      }
      setDrafts((data as PlaudDraftRow[]) ?? []);
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const setStatus = useCallback((row: PlaudDraftRow, status: "resolved" | "dismissed") => {
    const patch = { status, resolved_at: new Date().toISOString() };
    const client = getSupabase();
    const fallback = () =>
      enqueue("plaud_drafts", "upsert", [{ id: row.id, source_recording_id: row.source_recording_id, ...patch }]);
    if (!client) {
      fallback();
      return;
    }
    void client
      .from("plaud_drafts")
      .update(patch)
      .eq("id", row.id)
      .then(({ error }) => {
        if (error) fallback();
      });
  }, []);

  const advance = useCallback(() => setIdx((i) => i + 1), []);

  if (visibleDrafts === null) {
    return (
      <Shell onClose={onClose} inline={inline}>
        <div className="flex flex-col items-center justify-center py-10 gap-3 text-fg-muted">
          <Loader2 size={26} className="animate-spin text-accent-fg" />
          <span className="text-sm">Loading Plaud visits…</span>
        </div>
      </Shell>
    );
  }

  const current = visibleDrafts[idx];
  if (!current) {
    const reviewed = visibleDrafts.length;
    return (
      <Shell onClose={onClose} inline={inline}>
        <div className="flex flex-col items-center justify-center py-8 gap-3 text-center">
          <CheckCircle2 size={30} className="text-ok-fg" />
          <div className="text-sm text-fg-2">
            {reviewed === 0 ? "No pending Plaud visits." : `All caught up — ${reviewed} visit${reviewed === 1 ? "" : "s"} reviewed.`}
          </div>
          {reviewed === 0 && (
            <p className="text-xs text-fg-subtle max-w-xs">
              Drafts appear here after a Plaud ingestion run pulls your recent recordings.
            </p>
          )}
          {onClose && (
            <button
              onClick={onClose}
              className="mt-2 px-4 py-2 text-sm bg-accent hover:bg-accent-strong text-accent-on rounded-lg transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </Shell>
    );
  }

  return (
    <div>
      {/* Progress sits above the panel so the rep sees queue position.
          Inline embeds (desk) render it as an in-flow header line instead of
          a fixed-position pill, since there's no floating chrome to sit atop. */}
      {inline ? (
        <div className="mb-3 px-3 py-1.5 rounded-lg bg-surface border border-line text-xs text-fg-muted inline-block">
          Plaud Inbox · {idx + 1} / {visibleDrafts.length}
        </div>
      ) : (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[51] px-3 py-1 rounded-full bg-surface border border-line text-xs text-fg-muted shadow-lg">
          Plaud Inbox · {idx + 1} / {visibleDrafts.length}
        </div>
      )}
      <TranscriptPanel
        key={current.source_recording_id} // per-draft state isolation — keep
        initialExtraction={current.extraction}
        provenance={{
          recordingName: current.recording_name ?? undefined,
          recordedAt: current.recorded_at ?? undefined,
        }}
        onResolved={() => {
          setStatus(current, "resolved");
          logUsage("action", "plaud_inbox_resolved");
          advance();
        }}
        onSkip={() => {
          setStatus(current, "dismissed");
          logUsage("action", "plaud_inbox_dismissed");
          advance();
        }}
        // TranscriptPanel requires onClose (X button + Android back handler).
        // Inline embeds (no onClose) get a no-op here — its chrome, like this
        // component's fixed Shell, is a known limitation of the inline embed.
        onClose={onClose ?? (() => {})}
      />
    </div>
  );
}
