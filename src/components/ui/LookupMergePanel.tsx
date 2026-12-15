// Shows a place-lookup candidate beside the current record and lets the user choose which fields to apply.
import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import type { PlaceCandidate } from "../../lib/placeLookup";
import { diffCandidate, type LookupPatch, type MergeCurrent, type MergeKey } from "../../lib/lookupMerge";

export type { LookupPatch, MergeCurrent, MergeKey, MergeRow } from "../../lib/lookupMerge";

interface Props {
  current: MergeCurrent;
  candidate: PlaceCandidate;
  /** Receives only the checked rows. */
  onApply: (patch: LookupPatch, count: number) => void;
  onCancel: () => void;
  className?: string;
}

/**
 * Compact review list shown after a lookup pick: one row per differing field,
 * blank fields pre-checked ("fill"), non-blank ones unchecked ("replace") so
 * hand-entered data is never overwritten silently.
 */
export default function LookupMergePanel({ current, candidate, onApply, onCancel, className = "" }: Props) {
  const rows = useMemo(() => diffCandidate(current, candidate), [current, candidate]);
  const [checked, setChecked] = useState<Set<MergeKey>>(
    () => new Set(rows.filter((r) => r.mode === "fill").map((r) => r.key)),
  );

  const toggle = (key: MergeKey) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const count = rows.filter((r) => checked.has(r.key)).length;

  const handleApply = () => {
    const patch: Record<string, unknown> = {};
    for (const r of rows) if (checked.has(r.key)) patch[r.key] = r.value;
    onApply(patch as LookupPatch, count);
  };

  return (
    <div
      role="group"
      aria-label="Review lookup results"
      className={`bg-page border border-accent/40 rounded-lg p-3 space-y-2 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-fg-2 truncate">
          Found <span className="font-medium text-fg-strong">{candidate.name}</span>
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel lookup"
          className="text-fg-subtle hover:text-fg-2 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-[11px] text-fg-subtle">Everything already matches — nothing to apply.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => {
            const on = checked.has(r.key);
            return (
              <li key={r.key} className="text-[11px]">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(r.key)}
                    aria-label={`${r.mode === "fill" ? "Fill" : "Replace"} ${r.label}`}
                    className="mt-0.5 accent-accent"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-fg-subtle uppercase tracking-wider text-[10px] mr-1">{r.label}</span>
                    <span
                      className={`text-[10px] px-1 rounded mr-1 ${
                        r.mode === "fill" ? "bg-ok-soft text-ok-fg" : "bg-warn-soft text-warn-fg"
                      }`}
                    >
                      {r.mode}
                    </span>
                    <span className="block break-words">
                      {r.mode === "replace" && (
                        <>
                          <span className={on ? "line-through text-fg-subtle" : "text-fg-2"}>{r.current}</span>
                          <span className="text-fg-subtle mx-1">→</span>
                        </>
                      )}
                      <span className="text-fg-strong">{r.proposed}</span>
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 text-[11px] text-fg-muted hover:text-fg border border-line rounded"
        >
          Cancel
        </button>
        {rows.length > 0 && (
          <button
            type="button"
            onClick={handleApply}
            disabled={count === 0}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] bg-accent text-accent-on rounded hover:bg-accent/80 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Check className="w-3 h-3" /> Apply {count}
          </button>
        )}
      </div>
    </div>
  );
}
