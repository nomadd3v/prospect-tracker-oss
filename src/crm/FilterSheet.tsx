// Bottom sheet with the database filter controls (status, priority, area).
import { X, RefreshCw, Eye, EyeOff, Ban } from "lucide-react";
import type { DbPriority, DbStatus } from "../types/prospect";
import { DB_PRIORITY_ORDER, DB_STATUS_LABELS } from "../types/prospect";
import type { UiMode } from "../hooks/useUiMode";

const PRIORITY_CONFIG: Record<DbPriority, { label: string; color: string; bg: string; icon?: string }> = {
  fire:  { label: "Fire", color: "text-danger-fg",    bg: "bg-danger-soft",    icon: "🔥" },
  hot:   { label: "Hot",  color: "text-hot-fg", bg: "bg-hot-soft" },
  warm:  { label: "Warm", color: "text-warn-fg", bg: "bg-warn-soft" },
  cold:  { label: "Cold", color: "text-accent-fg",   bg: "bg-accent-soft"  },
  dead:  { label: "Dead", color: "text-fg-subtle",  bg: "bg-raised" },
};

const STATUS_COLORS: Record<DbStatus, string> = {
  unworked:   "bg-raised text-fg-muted",
  in_canvass: "bg-alt-soft text-alt-fg",
  canvassed:  "bg-info-soft text-info-fg",
  converted:  "bg-ok-soft text-ok-fg",
  lead:       "bg-accent-soft text-accent-fg",
};

interface FilterSheetProps {
  mode: UiMode;
  onClose: () => void;
  // Priority
  priorityFilter: Set<DbPriority>;
  togglePriority: (p: DbPriority) => void;
  // Status
  statusFilter: Set<DbStatus>;
  toggleStatus: (st: DbStatus) => void;
  // Area / Group
  areas: string[];
  groups: string[];
  areaFilter: string;
  setAreaFilter: (v: string) => void;
  groupFilter: string;
  setGroupFilter: (v: string) => void;
  // Toggles
  hideCooldown: boolean;
  setHideCooldown: (v: boolean) => void;
  showInactive: boolean;
  onToggleInactive: () => void;
  // Advanced actions
  onReassignAreas: () => void;
  // Clear all
  onClearAll: () => void;
}

/** Filter sheet; all state is owned by the parent and passed in. */
export default function FilterSheet({
  mode,
  onClose,
  priorityFilter,
  togglePriority,
  statusFilter,
  toggleStatus,
  areas,
  groups,
  areaFilter,
  setAreaFilter,
  groupFilter,
  setGroupFilter,
  hideCooldown,
  setHideCooldown,
  showInactive,
  onToggleInactive,
  onReassignAreas,
  onClearAll,
}: FilterSheetProps) {
  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-scrim"
        onClick={onClose}
      />

      {/* Sheet */}
      <div
        className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl bg-surface border-t border-line flex flex-col"
        style={{ maxHeight: "75vh", paddingBottom: "var(--sab)" }}
      >
        {/* Drag handle */}
        <div className="w-10 h-1 rounded-full bg-hover mx-auto mt-3 mb-1 shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 shrink-0">
          <span className="text-sm font-semibold text-fg">Filters</span>
          <button onClick={onClose} className="text-fg-subtle hover:text-fg-2 p-1">
            <X size={16} />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto px-4 pb-2 space-y-5">
          {/* Priority */}
          <div>
            <span className="block text-[11px] font-semibold text-fg-subtle uppercase tracking-wider mb-2">
              Priority
            </span>
            <div className="flex flex-wrap gap-2">
              {DB_PRIORITY_ORDER.map((p) => (
                <button
                  key={p}
                  onClick={() => togglePriority(p)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors min-h-[40px] ${
                    priorityFilter.has(p)
                      ? `${PRIORITY_CONFIG[p].bg} ${PRIORITY_CONFIG[p].color} ring-1 ring-current`
                      : "bg-page text-fg-muted"
                  }`}
                >
                  {PRIORITY_CONFIG[p].icon && <span className="mr-1">{PRIORITY_CONFIG[p].icon}</span>}
                  {PRIORITY_CONFIG[p].label}
                </button>
              ))}
            </div>
          </div>

          {/* Status */}
          <div>
            <span className="block text-[11px] font-semibold text-fg-subtle uppercase tracking-wider mb-2">
              Status
            </span>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(DB_STATUS_LABELS) as DbStatus[]).map((st) => (
                <button
                  key={st}
                  onClick={() => toggleStatus(st)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors min-h-[40px] ${
                    statusFilter.has(st)
                      ? `${STATUS_COLORS[st]} ring-1 ring-current`
                      : "bg-page text-fg-muted"
                  }`}
                >
                  {DB_STATUS_LABELS[st]}
                </button>
              ))}
            </div>
          </div>

          {/* More Filters */}
          <div>
            <span className="block text-[11px] font-semibold text-fg-subtle uppercase tracking-wider mb-2">
              More Filters
            </span>
            <div className="space-y-2">
              {/* Area */}
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="w-full h-11 px-3 bg-page border border-line rounded-lg text-sm text-fg-2 focus:outline-none focus:border-accent/50"
              >
                <option value="">All Areas</option>
                {areas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>

              {/* Group (conditional) */}
              {groups.length > 0 && (
                <select
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className={`w-full h-11 px-3 bg-page border rounded-lg text-sm focus:outline-none focus:border-accent/50 ${
                    groupFilter ? "border-info/50 text-info-fg" : "border-line text-fg-2"
                  }`}
                >
                  <option value="">All Groups</option>
                  {groups.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              )}

              {/* Toggle row */}
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setHideCooldown(!hideCooldown)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                    hideCooldown ? "bg-warn-soft text-warn-fg" : "bg-page text-fg-muted"
                  }`}
                >
                  {hideCooldown ? <EyeOff size={14} /> : <Eye size={14} />}
                  Hide Cooldown
                </button>

                {mode === "advanced" && (
                  <button
                    onClick={onToggleInactive}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                      showInactive
                        ? "bg-raised text-fg ring-1 ring-line-strong"
                        : "bg-page text-fg-muted"
                    }`}
                  >
                    <Ban size={14} />
                    {showInactive ? "Inactive" : "Show Inactive"}
                  </button>
                )}
              </div>

              {/* Reassign Areas (Advanced only) */}
              {mode === "advanced" && (
                <button
                  onClick={() => { onReassignAreas(); onClose(); }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm bg-page text-fg-muted hover:text-fg transition-colors"
                >
                  <RefreshCw size={14} /> Reassign Areas
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 pt-3 pb-4 border-t border-line flex gap-3 shrink-0">
          <button
            onClick={onClearAll}
            className="flex-1 py-2.5 rounded-lg bg-page border border-line text-sm text-fg-muted hover:text-fg transition-colors"
          >
            Clear All
          </button>
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg bg-accent hover:bg-accent-strong text-sm text-accent-on font-medium transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </>
  );
}
