// "Refresh signals" — metadata-only enrichment backfill.
//
// Reads a curated-import curated JSON and UPDATES the rv_/sos_/abc_ signals on
// records ALREADY in the corpus (matched by name), preview-then-commit. Distinct
// from Curated Import (insert-only, never touches existing records). Touches only
// enrichment metadata keys — never status/notes/verified or other metadata.

import { useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import { parseCuratedJson, CuratedImportError } from "../lib/curatedImport";
import { buildMetadataBackfill, type BackfillPlan } from "../lib/metadataBackfill";
import { logUsage } from "../lib/usageLog";

/** Button that refreshes enrichment signals on existing records without touching other fields. */
export default function MetadataBackfillButton() {
  const { dbRecords, dispatch } = useProspects();
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<BackfillPlan | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  async function handleFile(file: File) {
    try {
      const parsed = parseCuratedJson(await file.text());
      const p = buildMetadataBackfill(parsed.rows, dbRecords);
      if (p.patches.length === 0) {
        toast(
          "warning",
          p.matched === 0
            ? "No records in this file match your corpus (matched by name)."
            : "All matched records already have these signals — nothing to refresh.",
        );
        return;
      }
      setVersion(parsed.enrichmentVersion);
      setPlan(p);
    } catch (err) {
      if (err instanceof CuratedImportError) toast("error", err.message);
      else toast("error", "Could not read the file.");
    }
  }

  function handleConfirm() {
    if (!plan) return;
    dispatch({
      type: "BACKFILL_METADATA",
      patches: plan.patches.map((p) => ({ id: p.id, patch: p.patch })),
    });
    logUsage("action", "refresh_signals", { count: plan.patches.length });
    toast("success", `Refreshed signals on ${plan.patches.length} record${plan.patches.length === 1 ? "" : "s"}`);
    setPlan(null);
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />
      <button
        onClick={() => inputRef.current?.click()}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-info-fg hover:text-info-fg bg-info-soft border border-info/20 rounded-lg transition-colors"
      >
        <RefreshCw size={14} />
        Refresh signals
      </button>

      {plan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
          <div className="bg-surface border border-line w-full sm:max-w-md sm:rounded-xl p-4 sm:p-6 m-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
                <RefreshCw size={18} className="text-info-fg" /> Refresh enrichment signals
              </h3>
              <button onClick={() => setPlan(null)} className="text-fg-subtle hover:text-fg-2">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-info-fg">{plan.patches.length}</div>
                  <div className="text-xs text-fg-subtle">to update</div>
                </div>
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-ok-fg">{plan.newSos}</div>
                  <div className="text-xs text-fg-subtle">gain SoS</div>
                </div>
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-warn-fg">{plan.newAbc}</div>
                  <div className="text-xs text-fg-subtle">gain ABC</div>
                </div>
              </div>

              {plan.sampleNames.length > 0 && (
                <div className="text-xs text-fg-subtle truncate">{plan.sampleNames.join(", ")}{plan.patches.length > plan.sampleNames.length ? " …" : ""}</div>
              )}
              <div className="text-xs text-fg-subtle">
                {plan.matched} matched · {plan.unmatched} not in corpus{version ? ` · v${version}` : ""}
              </div>
              <p className="text-xs text-fg-subtle">
                Updates only the review/tenure/license signals — your statuses, notes, and
                verified contacts are untouched. Re-run “Re-rank by tier” afterward if tiers changed.
              </p>
            </div>

            <div className="flex justify-end gap-3 mt-5">
              <button onClick={() => setPlan(null)} className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                className="px-4 py-2 text-sm bg-info hover:bg-info-strong text-info-on rounded-lg transition-colors"
              >
                Refresh {plan.patches.length}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
