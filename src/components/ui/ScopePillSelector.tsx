// Two-pill toggle: "All Records" vs "Active List". Used by surfaces that
// compare scope vs corpus (Analytics, Settings export). Pair with
// `useScopeView()` which owns the mode + records.
//
// Hides itself when no list is active — the toggle has no meaning then.

import type { ScopeViewMode } from "../../hooks/useScopeView";

interface Props {
  mode: ScopeViewMode;
  onChange: (mode: ScopeViewMode) => void;
  hasActiveList: boolean;
  activeListName: string | null;
  allCount: number;
  scopeCount: number;
}

export default function ScopePillSelector({
  mode,
  onChange,
  hasActiveList,
  activeListName,
  allCount,
  scopeCount,
}: Props) {
  if (!hasActiveList) return null;

  const baseClass = "px-2.5 py-1 rounded-full text-[12px] font-medium transition-colors";
  const activeClass = "bg-accent text-accent-on";
  const idleClass = "bg-surface border border-line text-fg-muted hover:text-fg hover:border-accent/40";

  return (
    <div className="flex flex-wrap items-center gap-1.5 py-2">
      <span className="text-[11px] text-fg-subtle font-medium mr-0.5 shrink-0">View:</span>
      <button
        type="button"
        onClick={() => onChange("all")}
        className={`${baseClass} ${mode === "all" ? activeClass : idleClass}`}
      >
        All Records ({allCount})
      </button>
      <button
        type="button"
        onClick={() => onChange("scope")}
        className={`${baseClass} ${mode === "scope" ? activeClass : idleClass}`}
        title={activeListName ?? undefined}
      >
        {activeListName ?? "Active List"} ({scopeCount})
      </button>
    </div>
  );
}
