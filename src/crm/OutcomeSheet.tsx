// Bottom sheet for recording the outcome of a follow-up (chips plus a note).
import { useState } from "react";
import { X } from "lucide-react";
import type { AccountFollowUp, FollowUpType } from "../types/prospect";

const OUTCOME_CHIPS: Partial<Record<FollowUpType, string[]>> = {
  call: ["Spoke to DM", "Left voicemail", "No answer", "Callback scheduled", "Not interested"],
  text: ["Replied", "No reply", "Wrong number"],
  visit: ["Spoke to DM", "Dropped folder", "DM unavailable", "Come back later"],
  demo: ["Demo completed", "Rescheduled", "No-show", "Ready to close"],
  call_text: ["Spoke to DM", "Left voicemail", "No answer"],
};

interface OutcomeSheetProps {
  followUp: AccountFollowUp;
  onClose: () => void;
  onSave: (note: string) => void;
}

/** Collects a follow-up outcome (a chip and/or free text) and returns it as one note. */
export default function OutcomeSheet({ followUp, onClose, onSave }: OutcomeSheetProps) {
  const chips = OUTCOME_CHIPS[followUp.type] ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const [freeText, setFreeText] = useState("");

  function handleSave() {
    const parts = [selected, freeText.trim()].filter(Boolean);
    onSave(parts.join(" — "));
    onClose();
  }

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-scrim"
        onClick={onClose}
      />

      {/* Sheet */}
      <div className="fixed inset-x-0 bottom-0 z-[60] rounded-t-2xl bg-surface border-t border-line" style={{ paddingBottom: "var(--sab)" }}>
        {/* Drag handle */}
        <div className="w-10 h-1 rounded-full bg-hover mx-auto mt-3 mb-1" />

        <div className="px-4 pb-4">
          {/* Header */}
          <div className="flex items-center justify-between py-3">
            <p className="text-[14px] font-semibold text-fg-strong">How did it go?</p>
            <button onClick={onClose} className="p-1 text-fg-muted hover:text-fg">
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Outcome chips */}
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-3">
              {chips.map((chip) => (
                <button
                  key={chip}
                  onClick={() => setSelected(selected === chip ? null : chip)}
                  className={`px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors ${
                    selected === chip
                      ? "bg-accent border-accent text-accent-on"
                      : "bg-page border-line text-fg-2 hover:border-accent/40"
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {/* Free text */}
          <textarea
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            placeholder="Add a note… (optional)"
            rows={2}
            className="w-full bg-page border border-line rounded-xl px-3 py-2.5 text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/40 resize-none mb-3"
          />

          {/* Actions */}
          <div className="flex gap-2">
            <button
              onClick={handleSave}
              disabled={!selected && !freeText.trim()}
              className="flex-1 py-2.5 rounded-xl bg-accent hover:bg-accent-strong disabled:opacity-40 text-accent-on text-[13px] font-semibold transition-colors"
            >
              Save & Close
            </button>
            <button
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-raised text-fg-2 hover:text-fg-strong text-[13px] font-medium transition-colors"
            >
              Skip
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
