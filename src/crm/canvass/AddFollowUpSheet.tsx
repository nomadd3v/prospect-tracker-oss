// AddFollowUpSheet: bottom sheet for adding a follow-up to a stop. Fully self-contained
// (local form state only); recomputes its own date snapshot at module load,
// matching CanvassCard.tsx's own module-level `_TODAY_ISO` convention.

import { useState } from "react";
import type { FollowUpType } from "../../types/prospect";
import { FOLLOW_UP_TYPE_LABELS } from "../../types/prospect";
import { localTodayStr } from "../../lib/date";

/** Non-legacy follow-up types available for manual creation (excludes call_text) */
const MANUAL_FOLLOW_UP_TYPES: FollowUpType[] = [
  "call", "text", "visit", "email", "social", "research", "demo", "proposal",
];

// Module-level date snapshot — avoids Date.now() / new Date() in render
const _TODAY_ISO = localTodayStr();

function tomorrowISO(): string {
  const [y, m, d] = _TODAY_ISO.split("-").map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

interface AddFollowUpSheetProps {
  onClose: () => void;
  onAdd: (type: FollowUpType, date: string, note: string) => void;
}

/** Sheet for adding a follow-up (type, date, note) to a stop. */
export default function AddFollowUpSheet({ onClose, onAdd }: AddFollowUpSheetProps) {
  const [selectedType, setSelectedType] = useState<FollowUpType>("call");
  const [date, setDate] = useState(tomorrowISO());
  const [note, setNote] = useState("");

  const inputCls = "w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50";

  function handleAdd() {
    onAdd(selectedType, date, note.trim());
    onClose();
  }

  return (
    <div className="mt-3 pt-3 border-t border-line space-y-3">
      <p className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Add Follow-Up</p>

      {/* Type grid */}
      <div className="grid grid-cols-4 gap-1.5">
        {MANUAL_FOLLOW_UP_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setSelectedType(t)}
            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
              selectedType === t
                ? "bg-accent border-accent text-accent-on"
                : "bg-page border-line text-fg-muted hover:border-accent/40 hover:text-fg"
            }`}
          >
            {FOLLOW_UP_TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      {/* Date picker */}
      <div>
        <label className="block text-xs text-fg-subtle mb-1">Date</label>
        <input
          type="date"
          className={inputCls}
          value={date}
          min={_TODAY_ISO}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>

      {/* Note */}
      <div>
        <label className="block text-xs text-fg-subtle mb-1">Note (optional)</label>
        <textarea
          className={`${inputCls} resize-none`}
          rows={2}
          placeholder="Add a note…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      {/* Actions */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleAdd}
          disabled={!date}
          className="flex-1 py-2 text-xs font-medium bg-accent hover:bg-accent-strong text-accent-on rounded-lg transition-colors disabled:opacity-40"
        >
          Add Follow-Up
        </button>
        <button
          type="button"
          onClick={onClose}
          className="flex-1 py-2 text-xs text-fg-muted hover:text-fg bg-page border border-line rounded-lg transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
