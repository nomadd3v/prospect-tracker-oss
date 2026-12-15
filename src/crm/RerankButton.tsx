// "Re-rank by tier" — preview-then-commit batch hybrid re-rank.
// Computes computeRank() for every TIERED record (rv_revenue_tier present and
// ≠ UNKNOWN — NOT scoped to the active list), shows the band-change diff, and on
// confirm dispatches APPLY_RERANK (writes only metadata.rank*, never the legacy
// score/priority). Mirrors CuratedImportButton's preview pattern.

import { useState } from "react";
import { SlidersHorizontal, X, ArrowRight } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { logUsage } from "../lib/usageLog";
import { useToast } from "../components/ui/Toast";
import { computeRank, effectiveBand, RANK_VERSION, DB_PRIORITY_ORDER } from "../types/prospect";
import type { DbRecord, DbPriority } from "../types/prospect";

interface RankRow {
  id: string;
  rankScore: number;
  rankBand: DbPriority;
  rankVersion: string;
}

interface Preview {
  ranks: RankRow[];
  /** Band transitions among tiered records, e.g. "cold→warm": 40. */
  transitions: { from: DbPriority; to: DbPriority; n: number }[];
  changed: number;
  unchanged: number;
  tieredTotal: number;
}

function isTiered(r: DbRecord): boolean {
  const t = r.metadata?.rv_revenue_tier;
  return t != null && t !== "UNKNOWN";
}

function buildPreview(records: DbRecord[]): Preview {
  const tiered = records.filter(isTiered);
  const ranks: RankRow[] = [];
  const transitionMap = new Map<string, { from: DbPriority; to: DbPriority; n: number }>();
  let changed = 0;
  let unchanged = 0;

  for (const r of tiered) {
    const { rankScore, rankBand, rankVersion } = computeRank(r);
    ranks.push({ id: r.id, rankScore, rankBand, rankVersion });
    const before = effectiveBand(r); // current displayed band (rank if any, else legacy)
    if (before === rankBand) {
      unchanged++;
    } else {
      changed++;
      const key = `${before}→${rankBand}`;
      const ex = transitionMap.get(key);
      if (ex) ex.n++;
      else transitionMap.set(key, { from: before, to: rankBand, n: 1 });
    }
  }

  // Sort transitions hottest-destination first for a readable diff.
  const transitions = [...transitionMap.values()].sort(
    (a, b) => DB_PRIORITY_ORDER.indexOf(a.to) - DB_PRIORITY_ORDER.indexOf(b.to),
  );
  return { ranks, transitions, changed, unchanged, tieredTotal: tiered.length };
}

/** Previews and then commits a tier-based re-rank of the database. */
export default function RerankButton() {
  const { dbRecords, dispatch } = useProspects();
  const { toast } = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);

  function handleOpen() {
    const p = buildPreview(dbRecords);
    if (p.tieredTotal === 0) {
      toast("warning", "No tier-enriched records to re-rank. Import a curated set first.");
      return;
    }
    setPreview(p);
  }

  function handleConfirm() {
    if (!preview) return;
    dispatch({ type: "APPLY_RERANK", ranks: preview.ranks });
    logUsage("action", "rerank", { count: preview.tieredTotal });
    toast(
      "success",
      `Re-ranked ${preview.tieredTotal} record${preview.tieredTotal === 1 ? "" : "s"} (${preview.changed} band change${preview.changed === 1 ? "" : "s"})`,
    );
    setPreview(null);
  }

  return (
    <>
      <button
        onClick={handleOpen}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-alt-fg hover:text-alt-fg bg-alt-soft border border-alt/20 rounded-lg transition-colors"
      >
        <SlidersHorizontal size={14} />
        Re-rank by tier
      </button>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
          <div className="bg-surface border border-line w-full sm:max-w-md sm:rounded-xl p-4 sm:p-6 m-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
                <SlidersHorizontal size={18} className="text-alt-fg" /> Re-rank by tier
              </h3>
              <button onClick={() => setPreview(null)} className="text-fg-subtle hover:text-fg-2">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-alt-fg">{preview.changed}</div>
                  <div className="text-xs text-fg-subtle">band changes</div>
                </div>
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-fg-muted">{preview.unchanged}</div>
                  <div className="text-xs text-fg-subtle">unchanged</div>
                </div>
              </div>

              {preview.transitions.length > 0 ? (
                <div className="space-y-1">
                  <div className="text-xs text-fg-subtle">Changes:</div>
                  {preview.transitions.map((t) => (
                    <div key={`${t.from}-${t.to}`} className="flex items-center gap-2 text-xs text-fg-2">
                      <span className="capitalize text-fg-subtle">{t.from}</span>
                      <ArrowRight size={11} className="text-fg-subtle shrink-0" />
                      <span className="capitalize text-ok-fg">{t.to}</span>
                      <span className="ml-auto text-fg-muted">{t.n}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-fg-subtle">All tiered records already match their hybrid band.</p>
              )}

              <p className="text-xs text-fg-subtle">
                Re-ranking {preview.tieredTotal} tier-enriched record{preview.tieredTotal === 1 ? "" : "s"} ({RANK_VERSION}).
                Only the ranking band is updated — your statuses, notes, and scores are untouched.
              </p>
            </div>

            <div className="flex justify-end gap-3 mt-5">
              <button onClick={() => setPreview(null)} className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                className="px-4 py-2 text-sm bg-alt hover:bg-alt-strong text-alt-on rounded-lg transition-colors"
              >
                Apply re-rank
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
