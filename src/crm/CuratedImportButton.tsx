// "Import curated JSON" — the file-import entry the tracker previously lacked.
// Reads a curated JSON file, runs it through the safe
// INSERT-only processOutscraperRows path (name-dedup, blocklist, metadata
// passthrough), previews added/dupes, and commits via ADD_DB_RECORDS.

import { useRef, useState } from "react";
import { FileUp, X } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { logUsage } from "../lib/usageLog";
import { useToast } from "../components/ui/Toast";
import { processOutscraperRows } from "../lib/outscraper";
import { parseCuratedJson, CuratedImportError } from "../lib/curatedImport";
import type { DbRecord } from "../types/prospect";

interface Preview {
  rows: Record<string, unknown>[];
  added: number;
  dupes: number;
  records: DbRecord[];
  version: string | null;
  nameableCount: number;
}

/** Most frequent non-empty city among rows, as a default territory label. */
function defaultArea(rows: Record<string, unknown>[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const city = String(r["city"] ?? "").trim();
    if (city) counts.set(city, (counts.get(city) ?? 0) + 1);
  }
  let best = "";
  let bestN = 0;
  for (const [city, n] of counts) {
    if (n > bestN) {
      best = city;
      bestN = n;
    }
  }
  return best || "Curated Import";
}

/** Button that imports a curated JSON file, previews added/duplicate rows, then commits. */
export default function CuratedImportButton() {
  const { dbRecords, blocklist, dispatch } = useProspects();
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [area, setArea] = useState("");

  function recompute(rows: Record<string, unknown>[], areaLabel: string): Omit<Preview, "version" | "nameableCount"> {
    const res = processOutscraperRows(rows, areaLabel, dbRecords, blocklist);
    return { rows, added: res.added, dupes: res.dupes, records: res.records };
  }

  async function handleFile(file: File) {
    try {
      const text = await file.text();
      const parsed = parseCuratedJson(text);
      const initialArea = defaultArea(parsed.rows);
      setArea(initialArea);
      const counts = recompute(parsed.rows, initialArea);
      setPreview({ ...counts, version: parsed.enrichmentVersion, nameableCount: parsed.nameableCount });
    } catch (err) {
      if (err instanceof CuratedImportError) toast("error", err.message);
      else toast("error", "Could not read the file.");
    }
  }

  function onAreaChange(next: string) {
    setArea(next);
    if (preview) setPreview({ ...preview, ...recompute(preview.rows, next || "Curated Import") });
  }

  function handleConfirm() {
    if (!preview) return;
    if (preview.records.length === 0) {
      toast("warning", "Nothing to import — every record is already in your database.");
      setPreview(null);
      return;
    }
    dispatch({ type: "ADD_DB_RECORDS", records: preview.records as never[] });
    logUsage("action", "curated_import", { added: preview.added });
    toast("success", `Imported ${preview.added} record${preview.added === 1 ? "" : "s"} (${preview.dupes} already present)`);
    setPreview(null);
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
          e.target.value = ""; // allow re-selecting the same file
        }}
      />
      <button
        onClick={() => inputRef.current?.click()}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-ok-fg hover:text-ok-fg bg-ok-soft border border-ok/20 rounded-lg transition-colors"
      >
        <FileUp size={14} />
        Import curated JSON
      </button>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
          <div className="bg-surface border border-line w-full sm:max-w-md sm:rounded-xl p-4 sm:p-6 m-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
                <FileUp size={18} className="text-ok-fg" /> Import curated leads
              </h3>
              <button onClick={() => setPreview(null)} className="text-fg-subtle hover:text-fg-2">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-ok-fg">{preview.added}</div>
                  <div className="text-xs text-fg-subtle">new to import</div>
                </div>
                <div className="bg-page border border-line rounded-lg p-3">
                  <div className="text-2xl font-semibold text-fg-muted">{preview.dupes}</div>
                  <div className="text-xs text-fg-subtle">already present (skipped)</div>
                </div>
              </div>

              {/* Tier histogram + sample names — so the rep trusts the upstream gate */}
              {(() => {
                const newRecs = preview.records;
                if (newRecs.length === 0) return null;
                const counts = { HIGH: 0, MID: 0, LOW: 0 };
                for (const r of newRecs) {
                  const t = r.metadata?.rv_revenue_tier;
                  if (t === "HIGH" || t === "MID" || t === "LOW") counts[t]++;
                }
                const samples = newRecs.slice(0, 5).map((r) => r.businessName);
                return (
                  <div className="bg-page border border-line rounded-lg p-3 space-y-1.5">
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-ok-fg font-semibold">$$$ {counts.HIGH}</span>
                      <span className="text-warn-fg font-semibold">$$ {counts.MID}</span>
                      {counts.LOW > 0 && <span className="text-fg-muted font-semibold">$ {counts.LOW}</span>}
                      <span className="text-fg-subtle">by tier</span>
                    </div>
                    <div className="text-xs text-fg-subtle truncate">
                      {samples.join(", ")}{newRecs.length > samples.length ? " …" : ""}
                    </div>
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs text-fg-subtle mb-1">Territory / area label</label>
                <input
                  value={area}
                  onChange={(e) => onAreaChange(e.target.value)}
                  placeholder="Curated Import"
                  className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
                />
              </div>

              <div className="text-xs text-fg-subtle">
                {preview.nameableCount} named record{preview.nameableCount === 1 ? "" : "s"} in file
                {preview.version ? ` · enrichment v${preview.version}` : ""}
              </div>
              <p className="text-xs text-fg-subtle">
                Existing records are never overwritten — re-importing only adds new businesses.
              </p>
            </div>

            <div className="flex justify-end gap-3 mt-5">
              <button onClick={() => setPreview(null)} className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                disabled={preview.added === 0}
                className="px-4 py-2 text-sm bg-ok hover:bg-ok-strong text-ok-on rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Import {preview.added}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
