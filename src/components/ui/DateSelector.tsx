import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, formatShortDate, localTodayStr } from "../../lib/date";

/**
 * Compact day picker: prev/next arrows + native date input + "Today" shortcut.
 * Controlled; the parent owns the YYYY-MM-DD value (usually via
 * useSelectedDate()).
 */
export default function DateSelector({
  value,
  onChange,
  label,
  className = "",
}: {
  value: string;
  onChange: (next: string) => void;
  label?: string;
  className?: string;
}) {
  const today = localTodayStr();
  const isToday = value === today;
  return (
    <div
      className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 ${className}`}
      style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
      data-testid="date-selector"
    >
      {label && <span className="text-xs text-fg-subtle pl-1 pr-0.5">{label}</span>}
      <button
        type="button"
        onClick={() => onChange(addDays(value, -1))}
        className="p-1 rounded text-fg-muted hover:text-fg hover:bg-raised"
        aria-label="Previous day"
      >
        <ChevronLeft size={14} />
      </button>
      <input
        type="date"
        value={value}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
        className="bg-transparent text-xs text-fg focus:outline-none [color-scheme:dark]"
        aria-label="Selected date"
      />
      <button
        type="button"
        onClick={() => onChange(addDays(value, 1))}
        className="p-1 rounded text-fg-muted hover:text-fg hover:bg-raised"
        aria-label="Next day"
      >
        <ChevronRight size={14} />
      </button>
      <span className="text-[11px] text-fg-subtle hidden sm:inline">{formatShortDate(value)}</span>
      {!isToday && (
        <button
          type="button"
          onClick={() => onChange(today)}
          className="ml-0.5 px-1.5 py-0.5 rounded text-[11px] text-accent-fg hover:text-accent-fg hover:bg-accent-soft"
        >
          Today
        </button>
      )}
    </div>
  );
}
