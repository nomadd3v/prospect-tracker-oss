// Database tab: browse, filter, sort and bulk-act on the scraped prospect corpus.
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Search, X, ChevronDown, ChevronUp, Trash2, Upload,
  Download, MapPin,
  FileJson, Tag,
  ClipboardList, CalendarDays, AlertTriangle,
  Map, Database, Route, Ban,
  Filter,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useIsMobile } from "../hooks/useIsMobile";
import { useToast } from "../components/ui/Toast";
import { autoFillWeek } from "../lib/weekPlanner";
import { useGeocoder } from "../hooks/useGeocoder";
import MapPanel from "./MapPanel";
import OutscraperPanel from "./OutscraperPanel";
import CuratedImportButton from "./CuratedImportButton";
import RerankButton from "./RerankButton";
import MetadataBackfillButton from "./MetadataBackfillButton";
import AiPriorityPanel from "./AiPriorityPanel";
import CorridorPlannerPanel from "./CorridorPlannerPanel";
import ScopeSelector from "./ScopeSelector";
import { RecordRow } from "./DatabaseCard";
import FilterSheet from "./FilterSheet";
import { localTodayStr, weekStartMonday, weekDates, addDays } from "../lib/date";
import { useSelectedDate } from "../store/SelectedDateContext";
import type { DbRecord, DbPriority, DbStatus } from "../types/prospect";
import { DB_PRIORITY_ORDER, DB_STATUS_LABELS, effectiveScore } from "../types/prospect";
import { tierRank } from "./tierDisplay";
import { useUiMode } from "../hooks/useUiMode";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type SubTab = "browse" | "planner" | "map" | "outscraper" | "import" | "corridor";

const LOCAL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

const PRIORITY_CONFIG: Record<DbPriority, { label: string; color: string; bg: string; icon?: string }> = {
  fire:  { label: "Fire", color: "text-danger-fg",    bg: "bg-danger-soft",    icon: "🔥" },
  hot:   { label: "Hot",  color: "text-hot-fg", bg: "bg-hot-soft" },
  warm:  { label: "Warm", color: "text-warn-fg", bg: "bg-warn-soft" },
  cold:  { label: "Cold", color: "text-accent-fg",   bg: "bg-accent-soft"  },
  dead:  { label: "Dead", color: "text-fg-subtle",  bg: "bg-raised" },
};

const STATUS_COLORS: Record<DbStatus, string> = {
  unworked:  "bg-raised text-fg-muted",
  in_canvass: "bg-alt-soft text-alt-fg",
  canvassed: "bg-info-soft text-info-fg",
  converted: "bg-ok-soft text-ok-fg",
  lead:      "bg-accent-soft text-accent-fg",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayISO() {
  return localTodayStr();
}

function isOnCooldown(rec: DbRecord): boolean {
  if (!rec.cooldownDate) return false;
  return rec.cooldownDate > todayISO();
}

function scoreColor(score: number): string {
  if (score >= 85) return "text-ok-fg";
  if (score >= 65) return "text-warn-fg";
  if (score >= 45) return "text-hot-fg";
  return "text-danger-fg";
}

function PriorityBadge({ priority }: { priority: DbPriority }) {
  const cfg = PRIORITY_CONFIG[priority];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${cfg.bg} ${cfg.color}`}>
      {cfg.icon && <span>{cfg.icon}</span>}
      {cfg.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// CSV Parser Helper
// ---------------------------------------------------------------------------

function parseCSV(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  // Parse header
  const headers = parseCSVLine(lines[0]);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h.trim()] = (values[idx] || "").trim();
    });
    rows.push(row);
  }
  return rows;
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export default function DatabaseTab() {
  const { dbRecords, activeListId, lists, dispatch } = useProspects();
  const { toast } = useToast();
  const { mode } = useUiMode();

  const [subTab, setSubTab] = useState<SubTab>("browse");
  const [subTabSheetOpen, setSubTabSheetOpen] = useState(false);
  const [scopeSheetOpen, setScopeSheetOpen] = useState(false);

  // Simple mode always shows browse — derive without a setState-in-effect
  const effectiveSubTab = mode === "simple" ? "browse" : subTab;

  // Apply active list scope filter before passing to BrowsePanel.
  // BrowsePanel handles the inactive filter itself (has a show-inactive toggle),
  // so we include inactive here; other panels that consume `dbRecords` directly
  // (Planner/Map/Import) should filter `r.inactive` at their own surface.
  const scopedRecords = useMemo(
    () => activeListId
      ? dbRecords.filter((r) => r.listIds?.includes(activeListId))
      : dbRecords,
    [dbRecords, activeListId],
  );

  // Scope-AND-active records for auto-functions like WeekPlanner.autoFillWeek.
  // When a list is active, day-assignment must respect the user's chosen scope.
  const scopedActiveRecords = useMemo(
    () => scopedRecords.filter((r) => !r.inactive),
    [scopedRecords],
  );

  return (
    <div className="flex flex-col h-full">
      {/* Sub-tab bar — hidden in Simple mode */}
      {mode === "advanced" && (
        <div className="flex items-center gap-1 px-3 pt-3 pb-2 border-b border-line">
          {/* Browse always pinned */}
          <button
            onClick={() => setSubTab("browse")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors shrink-0 ${
              subTab === "browse" ? "bg-accent-soft text-accent-fg" : "text-fg-muted hover:text-fg hover:bg-surface"
            }`}
          >
            <Search size={15} /> Browse
          </button>

          {/* Active non-Browse tab shown inline — tap to open sheet */}
          {subTab !== "browse" && (
            <button
              onClick={() => setSubTabSheetOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium bg-accent-soft text-accent-fg shrink-0"
            >
              {subTab === "planner" && <><CalendarDays size={15} /> Week Planner</>}
              {subTab === "map" && <><Map size={15} /> Map</>}
              {subTab === "outscraper" && <><Database size={15} /> Outscraper (quick pull)</>}
              {subTab === "import" && <><Upload size={15} /> Import / Export</>}
              {subTab === "corridor" && <><Route size={15} /> Corridor Planner</>}
            </button>
          )}

          {/* More ▾ */}
          <button
            onClick={() => setSubTabSheetOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium text-fg-muted hover:text-fg hover:bg-surface transition-colors ml-auto shrink-0"
          >
            More <ChevronDown size={14} />
          </button>
        </div>
      )}

      {/* Scope trigger — Advanced + Browse only */}
      {mode === "advanced" && effectiveSubTab === "browse" && (
        <div className="px-3 py-2 border-b border-line bg-page">
          <button
            onClick={() => setScopeSheetOpen(true)}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-lg bg-surface border border-line text-sm text-fg-2 hover:border-accent/40 transition-colors"
          >
            <span className="text-xs text-fg-subtle shrink-0">Viewing:</span>
            <span className="font-medium truncate">
              {activeListId ? (lists.find((l) => l.id === activeListId)?.name ?? "List") : "All Records"}
            </span>
            <span className="text-fg-subtle shrink-0">({scopedRecords.length})</span>
            <ChevronDown size={14} className="ml-auto text-fg-subtle shrink-0" />
          </button>
        </div>
      )}

      {/* SubTab Sheet */}
      {subTabSheetOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-scrim" onClick={() => setSubTabSheetOpen(false)} />
          <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl bg-surface border-t border-line" style={{ maxHeight: "40vh", paddingBottom: "var(--sab)" }}>
            <div className="w-10 h-1 rounded-full bg-hover mx-auto mt-3 mb-1" />
            <div className="flex items-center justify-between px-4 py-2">
              <span className="text-sm font-semibold text-fg">More Views</span>
              <button onClick={() => setSubTabSheetOpen(false)} className="text-fg-subtle hover:text-fg-2 p-1"><X size={16} /></button>
            </div>
            <div className="overflow-y-auto pb-2">
              {([
                { key: "planner" as SubTab, label: "Week Planner", icon: <CalendarDays size={18} /> },
                { key: "map" as SubTab, label: "Map", icon: <Map size={18} /> },
                { key: "import" as SubTab, label: "Import / Export", icon: <Upload size={18} /> },
                { key: "outscraper" as SubTab, label: "Outscraper (quick pull)", icon: <Database size={18} /> },
                { key: "corridor" as SubTab, label: "Corridor Planner", icon: <Route size={18} /> },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  onClick={() => { setSubTab(t.key); setSubTabSheetOpen(false); }}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors ${
                    subTab === t.key ? "text-accent-fg bg-accent-soft" : "text-fg-2 hover:bg-accent-soft hover:text-fg-strong"
                  }`}
                >
                  <span className="text-fg-subtle">{t.icon}</span>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Scope Sheet */}
      {scopeSheetOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-scrim" onClick={() => setScopeSheetOpen(false)} />
          <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl bg-surface border-t border-line flex flex-col" style={{ maxHeight: "55vh", paddingBottom: "var(--sab)" }}>
            <div className="w-10 h-1 rounded-full bg-hover mx-auto mt-3 mb-1 shrink-0" />
            <div className="flex items-center justify-between px-4 py-2 shrink-0">
              <span className="text-sm font-semibold text-fg">Scope</span>
              <button onClick={() => setScopeSheetOpen(false)} className="text-fg-subtle hover:text-fg-2 p-1"><X size={16} /></button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <ScopeSelector large />
            </div>
            <div className="px-4 py-3 border-t border-line shrink-0">
              <button onClick={() => setScopeSheetOpen(false)} className="w-full py-2.5 rounded-lg bg-accent hover:bg-accent-strong text-sm text-accent-on font-medium transition-colors">
                Done
              </button>
            </div>
          </div>
        </>
      )}

      {/* Panels */}
      <div className="flex-1 overflow-hidden">
        {effectiveSubTab === "browse" && <BrowsePanel records={scopedRecords} dispatch={dispatch} toast={toast} mode={mode} />}
        {effectiveSubTab === "planner" && (
          <div className="flex flex-col h-full overflow-y-auto">
            <div className="px-4 pt-3">
              <AiPriorityPanel />
            </div>
            <WeekPlanner records={scopedActiveRecords} dispatch={dispatch} toast={toast} mode={mode} />
          </div>
        )}
        {effectiveSubTab === "map" && <MapPanel />}
        {effectiveSubTab === "outscraper" && <OutscraperPanel />}
        {effectiveSubTab === "import" && <ImportPanel records={dbRecords} dispatch={dispatch} toast={toast} mode={mode} />}
        {effectiveSubTab === "corridor" && (
          <div className="flex-1 overflow-y-auto p-4">
            <CorridorPlannerPanel />
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// Browse Panel
// ===========================================================================

type ToastFn = (type: "success" | "error" | "warning" | "info", message: string) => void;

interface PanelProps {
  records: DbRecord[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dispatch: React.Dispatch<any>;
  toast: ToastFn;
  mode: "advanced" | "simple";
}

function BrowsePanel({ records, dispatch, toast, mode }: PanelProps) {
  const { lists, setRecordLists } = useProspects();
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<Set<DbPriority>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<DbStatus>>(new Set());
  const [areaFilter, setAreaFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [hideCooldown, setHideCooldown] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [highOnly, setHighOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [bulkStatusOpen, setBulkStatusOpen] = useState(false);
  const [bulkDayOpen, setBulkDayOpen] = useState(false);
  const [bulkGroupOpen, setBulkGroupOpen] = useState(false);
  const [bulkListOpen, setBulkListOpen] = useState(false);
  const [groupInput, setGroupInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [bulkMoreOpen, setBulkMoreOpen] = useState(false);

  const areas = useMemo(
    () => [...new Set(records.map((r) => r.area).filter(Boolean))].sort(),
    [records],
  );

  const groups = useMemo(
    () => [...new Set(records.map((r) => r.metadata?.grp).filter((g): g is string => !!g))].sort(),
    [records],
  );

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const out = records.filter((r) => {
      if (!showInactive && r.inactive) return false;
      if (showInactive && !r.inactive) return false;
      if (q && !r.businessName.toLowerCase().includes(q) && !r.address.toLowerCase().includes(q) && !r.city.toLowerCase().includes(q)) return false;
      if (highOnly && (r.metadata?.rv_revenue_tier ?? "UNKNOWN") !== "HIGH") return false;
      if (priorityFilter.size > 0 && !priorityFilter.has(r.priority)) return false;
      if (statusFilter.size > 0 && !statusFilter.has(r.status)) return false;
      if (areaFilter && r.area !== areaFilter) return false;
      if (groupFilter && (r.metadata?.grp ?? "") !== groupFilter) return false;
      if (hideCooldown && isOnCooldown(r)) return false;
      return true;
    });
    // Default sort: tier HIGH>MID>LOW (none last), then recent review
    // velocity desc, then the effective (hybrid-or-legacy) score desc.
    return out.sort((a, b) => {
      const tr = tierRank(a.metadata?.rv_revenue_tier) - tierRank(b.metadata?.rv_revenue_tier);
      if (tr !== 0) return tr;
      const rv = (b.metadata?.rv_reviews_per_month_recent ?? 0) - (a.metadata?.rv_reviews_per_month_recent ?? 0);
      if (rv !== 0) return rv;
      return effectiveScore(b) - effectiveScore(a);
    });
  }, [records, search, highOnly, priorityFilter, statusFilter, areaFilter, groupFilter, hideCooldown, showInactive]);

  const toggleSelect = (id: string) =>
    setSelected((prev) => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  const selectAll = () => setSelected(new Set(filtered.map((r) => r.id)));
  const clearSelection = () => setSelected(new Set());

  const togglePriority = (p: DbPriority) =>
    setPriorityFilter((prev) => { const s = new Set(prev); if (s.has(p)) s.delete(p); else s.add(p); return s; });
  const toggleStatus = (st: DbStatus) =>
    setStatusFilter((prev) => { const s = new Set(prev); if (s.has(st)) s.delete(st); else s.add(st); return s; });

  // Bulk actions
  // Bulk-add targets the shared selected planning date (desk) / today (field).
  const { date: selectedDate } = useSelectedDate();
  const bulkAddToCanvass = () => {
    const ids = [...selected];
    dispatch({ type: "DB_TO_CANVASS", ids, date: selectedDate });
    toast("success", `Added ${ids.length} records to canvass for ${selectedDate}`);
    clearSelection();
  };

  const bulkChangeStatus = (status: DbStatus) => {
    const ids = [...selected];
    dispatch({ type: "BULK_UPDATE_DB_STATUS", ids, status });
    toast("success", `Updated ${ids.length} records to ${DB_STATUS_LABELS[status]}`);
    clearSelection();
    setBulkStatusOpen(false);
  };

  const bulkAssignDay = (day: string) => {
    const ids = [...selected];
    dispatch({ type: "BULK_ASSIGN_DAY", ids, day });
    toast("success", `Assigned ${ids.length} records to ${day}`);
    clearSelection();
    setBulkDayOpen(false);
  };

  const bulkDelete = () => {
    const ids = [...selected];
    dispatch({ type: "DELETE_DB_RECORDS", ids });
    toast("success", `Deleted ${ids.length} records`);
    clearSelection();
    setConfirmDelete(false);
  };

  const bulkBlocklist = () => {
    const ids = [...selected];
    const names = records.filter((r) => ids.includes(r.id)).map((r) => r.businessName);
    dispatch({ type: "ADD_TO_BLOCKLIST", names });
    dispatch({ type: "DELETE_DB_RECORDS", ids });
    toast("warning", `Blocklisted and removed ${ids.length} records`);
    clearSelection();
  };

  const bulkSetGroup = (group: string) => {
    const ids = [...selected];
    dispatch({ type: "BULK_SET_GROUP", ids, group });
    toast("success", group ? `Set group "${group}" on ${ids.length} records` : `Cleared group on ${ids.length} records`);
    clearSelection();
    setBulkGroupOpen(false);
    setGroupInput("");
  };

  const bulkMarkInactive = (inactive: boolean) => {
    const ids = [...selected];
    ids.forEach((id) => dispatch({ type: "TOGGLE_DB_INACTIVE", id, inactive }));
    toast(inactive ? "warning" : "success",
      inactive ? `Marked ${ids.length} records inactive` : `Reactivated ${ids.length} records`);
    clearSelection();
  };

  const bulkAddToList = async (listId: string) => {
    const ids = [...selected];
    const list = lists.find((l) => l.id === listId);
    await Promise.all(ids.map((id) => setRecordLists(id, listId, "add")));
    toast("success", `Added ${ids.length} records to "${list?.name ?? "list"}"`);
    clearSelection();
    setBulkListOpen(false);
  };

  const reassignAreas = () => {
    dispatch({ type: "REASSIGN_AREAS_FROM_ADDRESS" });
    toast("info", "Areas reassigned from address fields");
  };

  const clearAllFilters = () => {
    setPriorityFilter(new Set());
    setStatusFilter(new Set());
    setAreaFilter("");
    setGroupFilter("");
    setHideCooldown(false);
    if (showInactive) { setShowInactive(false); clearSelection(); }
  };

  const activeFilterCount =
    priorityFilter.size +
    statusFilter.size +
    (areaFilter ? 1 : 0) +
    (groupFilter ? 1 : 0) +
    (hideCooldown ? 1 : 0) +
    (mode === "advanced" && showInactive ? 1 : 0);

  return (
    <div className="flex flex-col h-full">
      {/* Compact toolbar */}
      <div className="px-3 py-2 border-b border-line bg-page">
        {/* Search + Filters: stacked full-width rows below sm, one row from sm up */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative flex-1 w-full">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
            <input
              type="text"
              placeholder="Search name, address, city..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-2 bg-surface border border-line rounded-lg text-sm text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
            />
            {search && (
              <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg-2">
                <X size={13} />
              </button>
            )}
          </div>

          <button
            onClick={() => setFiltersOpen(true)}
            className={`relative flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors sm:shrink-0 w-full sm:w-auto ${
              activeFilterCount > 0
                ? "bg-accent-soft text-accent-fg border border-accent/40"
                : "bg-surface border border-line text-fg-muted hover:text-fg"
            }`}
          >
            <Filter size={13} />
            Filters
            {activeFilterCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-accent text-accent-on text-[9px] flex items-center justify-center font-bold leading-none">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Tier filter chip — set is pre-curated HIGH/MID, so a boolean HIGH-only, not a 3-way picker */}
        <div className="flex items-center gap-2 mt-1.5">
          <button
            onClick={() => setHighOnly((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
              highOnly
                ? "bg-ok-soft text-ok-fg border border-ok/40"
                : "bg-surface border border-line text-fg-muted hover:text-fg"
            }`}
          >
            $$$ HIGH only
          </button>
        </div>

        {/* Results count + Select All */}
        <div className="flex items-center justify-between mt-1.5">
          <span className="text-xs text-fg-subtle">
            {filtered.length} of {records.length} records
          </span>
          {mode === "advanced" && filtered.length > 0 && (
            <button onClick={selected.size === filtered.length ? clearSelection : selectAll} className="text-xs text-accent-fg hover:text-accent-fg">
              {selected.size === filtered.length ? "Deselect All" : "Select All"}
            </button>
          )}
        </div>
      </div>

      {/* Filter sheet */}
      {filtersOpen && (
        <FilterSheet
          mode={mode}
          onClose={() => setFiltersOpen(false)}
          priorityFilter={priorityFilter}
          togglePriority={togglePriority}
          statusFilter={statusFilter}
          toggleStatus={toggleStatus}
          areas={areas}
          groups={groups}
          areaFilter={areaFilter}
          setAreaFilter={setAreaFilter}
          groupFilter={groupFilter}
          setGroupFilter={setGroupFilter}
          hideCooldown={hideCooldown}
          setHideCooldown={setHideCooldown}
          showInactive={showInactive}
          onToggleInactive={() => { setShowInactive(!showInactive); clearSelection(); }}
          onReassignAreas={reassignAreas}
          onClearAll={clearAllFilters}
        />
      )}

      {/* Bulk action bar (Advanced mode only) — single 44px row */}
      {mode === "advanced" && selected.size > 0 && (
        <div className="flex items-center gap-2 px-3 h-11 bg-accent-soft border-b border-accent/20 shrink-0">
          <span className="text-xs text-accent-fg font-medium shrink-0">{selected.size} sel</span>

          <button onClick={bulkAddToCanvass} className="px-2.5 py-1.5 rounded bg-accent text-xs text-accent-on font-medium hover:bg-accent-strong transition-colors shrink-0">
            + Canvass
          </button>

          {/* Status dropdown */}
          <div className="relative shrink-0">
            <button
              onClick={() => { setBulkStatusOpen(!bulkStatusOpen); }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-page border border-accent/20 text-xs text-fg-2 hover:border-accent/40 transition-colors"
            >
              Status <ChevronDown size={12} />
            </button>
            {bulkStatusOpen && (
              <div className="absolute bottom-full left-0 mb-1 bg-surface border border-line rounded-lg shadow-xl z-20 py-1 min-w-[140px]">
                {(Object.keys(DB_STATUS_LABELS) as DbStatus[]).map((st) => (
                  <button key={st} onClick={() => bulkChangeStatus(st)} className="block w-full text-left px-3 py-2 text-xs text-fg-2 hover:bg-accent-soft transition-colors">
                    {DB_STATUS_LABELS[st]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* More ▾ → opens BulkMoreSheet */}
          <button
            onClick={() => { setBulkMoreOpen(true); setBulkStatusOpen(false); }}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-page border border-accent/20 text-xs text-fg-2 hover:border-accent/40 transition-colors shrink-0"
          >
            More <ChevronDown size={12} />
          </button>

          <button onClick={clearSelection} className="ml-auto text-fg-subtle hover:text-fg-2 shrink-0">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Bulk More Sheet */}
      {bulkMoreOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-scrim"
            onClick={() => { setBulkMoreOpen(false); setBulkDayOpen(false); setBulkGroupOpen(false); setBulkListOpen(false); setConfirmDelete(false); }}
          />
          <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl bg-surface border-t border-line" style={{ maxHeight: "70vh", paddingBottom: "var(--sab)" }}>
            <div className="w-10 h-1 rounded-full bg-hover mx-auto mt-3 mb-1" />
            <div className="flex items-center justify-between px-4 py-2">
              <span className="text-sm font-semibold text-fg">
                More Actions <span className="text-xs text-fg-subtle font-normal">({selected.size} selected)</span>
              </span>
              <button onClick={() => setBulkMoreOpen(false)} className="text-fg-subtle hover:text-fg-2 p-1"><X size={16} /></button>
            </div>
            <div className="overflow-y-auto pb-4">
              {/* Assign Day */}
              <button
                onClick={() => setBulkDayOpen(!bulkDayOpen)}
                className="w-full flex items-center justify-between px-4 py-3.5 text-sm text-fg hover:bg-accent-soft transition-colors"
              >
                <span className="flex items-center gap-3"><CalendarDays size={16} className="text-fg-muted" /> Assign Day</span>
                <ChevronDown size={14} className={`text-fg-subtle transition-transform ${bulkDayOpen ? "rotate-180" : ""}`} />
              </button>
              {bulkDayOpen && (
                <div className="flex gap-2 px-8 pb-3">
                  {LOCAL_DAYS.map((d) => (
                    <button key={d} onClick={() => { bulkAssignDay(d); setBulkMoreOpen(false); }} className="flex-1 py-2.5 rounded-lg bg-page text-xs text-fg-2 hover:bg-accent-soft hover:text-fg-strong transition-colors">
                      {d}
                    </button>
                  ))}
                </div>
              )}

              {/* Set Group */}
              <button
                onClick={() => setBulkGroupOpen(!bulkGroupOpen)}
                className="w-full flex items-center justify-between px-4 py-3.5 text-sm text-fg hover:bg-accent-soft transition-colors"
              >
                <span className="flex items-center gap-3"><Tag size={16} className="text-fg-muted" /> Set Group</span>
                <ChevronDown size={14} className={`text-fg-subtle transition-transform ${bulkGroupOpen ? "rotate-180" : ""}`} />
              </button>
              {bulkGroupOpen && (
                <div className="px-8 pb-3 space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={groupInput}
                      onChange={(e) => setGroupInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { bulkSetGroup(groupInput.trim()); setBulkMoreOpen(false); } }}
                      placeholder="Group name…"
                      className="flex-1 px-2 py-2 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-info/50"
                    />
                    <button onClick={() => { bulkSetGroup(groupInput.trim()); setBulkMoreOpen(false); }} className="px-3 py-2 rounded bg-info text-xs text-info-on hover:bg-info-strong">Set</button>
                  </div>
                  {groups.map((g) => (
                    <button key={g} onClick={() => { bulkSetGroup(g); setBulkMoreOpen(false); }} className="block w-full text-left px-2 py-2 text-xs text-info-fg hover:bg-accent-soft rounded transition-colors">
                      {g}
                    </button>
                  ))}
                  <button onClick={() => { bulkSetGroup(""); setBulkMoreOpen(false); }} className="block w-full text-left px-2 py-1.5 text-xs text-fg-subtle hover:text-danger-fg hover:bg-danger/10 rounded transition-colors">
                    Clear Group
                  </button>
                </div>
              )}

              {/* Add to List */}
              {lists.length > 0 && (
                <>
                  <button
                    onClick={() => setBulkListOpen(!bulkListOpen)}
                    className="w-full flex items-center justify-between px-4 py-3.5 text-sm text-fg hover:bg-accent-soft transition-colors"
                  >
                    <span className="flex items-center gap-3"><ClipboardList size={16} className="text-fg-muted" /> Add to List</span>
                    <ChevronDown size={14} className={`text-fg-subtle transition-transform ${bulkListOpen ? "rotate-180" : ""}`} />
                  </button>
                  {bulkListOpen && (
                    <div className="px-8 pb-3 space-y-1">
                      {lists.map((l) => (
                        <button key={l.id} onClick={() => { bulkAddToList(l.id); setBulkMoreOpen(false); }} className="block w-full text-left px-2 py-2.5 text-xs text-fg-2 hover:bg-accent-soft rounded transition-colors">
                          {l.name}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              <div className="mx-4 my-1 border-t border-line" />

              {/* Mark Inactive / Reactivate */}
              <button
                onClick={() => { bulkMarkInactive(!showInactive); setBulkMoreOpen(false); }}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-sm text-fg-2 hover:bg-accent-soft transition-colors"
              >
                <Ban size={16} className="text-fg-muted" />
                {showInactive ? "Reactivate Selected" : "Mark Inactive"}
              </button>

              {/* Blocklist */}
              <button
                onClick={() => { bulkBlocklist(); setBulkMoreOpen(false); }}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-sm text-fg-2 hover:bg-danger/10 hover:text-danger-fg transition-colors"
              >
                <AlertTriangle size={16} className="text-fg-muted" />
                Blocklist & Remove
              </button>

              {/* Delete */}
              {!confirmDelete ? (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full flex items-center gap-3 px-4 py-3.5 text-sm text-danger-fg hover:bg-danger/10 transition-colors"
                >
                  <Trash2 size={16} /> Delete Selected
                </button>
              ) : (
                <div className="px-4 py-3 flex items-center gap-3">
                  <span className="text-sm text-danger-fg flex-1">Confirm delete {selected.size}?</span>
                  <button onClick={() => { bulkDelete(); setBulkMoreOpen(false); }} className="px-4 py-2 rounded bg-danger text-sm text-danger-on hover:bg-danger-strong">Delete</button>
                  <button onClick={() => setConfirmDelete(false)} className="px-4 py-2 rounded bg-surface border border-line text-sm text-fg-muted">Cancel</button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Record list — virtualized */}
      <VirtualRecordList
        filtered={filtered}
        selected={selected}
        expandedId={expandedId}
        toggleSelect={toggleSelect}
        setExpandedId={setExpandedId}
        dispatch={dispatch}
        toast={toast}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Virtual Record List
// ---------------------------------------------------------------------------

function VirtualRecordList({
  filtered,
  selected,
  expandedId,
  toggleSelect,
  setExpandedId,
  dispatch,
  toast,
}: {
  filtered: DbRecord[];
  selected: Set<string>;
  expandedId: string | null;
  toggleSelect: (id: string) => void;
  setExpandedId: (id: string | null) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dispatch: React.Dispatch<any>;
  toast: ToastFn;
}) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => expandedId === filtered[index]?.id ? 240 : 56,
    overscan: 10,
  });

  // Re-measure when expandedId changes
  useEffect(() => {
    virtualizer.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedId]);

  if (filtered.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center py-16 text-fg-subtle">
        <ClipboardList size={40} className="mb-3 opacity-40" />
        <p className="text-sm">No records match your filters</p>
      </div>
    );
  }

  return (
    <div ref={parentRef} className="flex-1 overflow-y-auto px-4 py-2">
      <div
        style={{ height: `${virtualizer.getTotalSize()}px`, width: "100%", position: "relative" }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const rec = filtered[virtualRow.index];
          return (
            <div
              key={rec.id}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <div className="pb-1">
                <RecordRow
                  record={rec}
                  isSelected={selected.has(rec.id)}
                  isExpanded={expandedId === rec.id}
                  onToggleSelect={() => toggleSelect(rec.id)}
                  onToggleExpand={() => setExpandedId(expandedId === rec.id ? null : rec.id)}
                  dispatch={dispatch}
                  toast={toast}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// RecordRow and RecordDetail are in ./DatabaseCard.tsx
// They are imported at the top of this file.

// ===========================================================================
// Week Planner Panel
// ===========================================================================

function WeekPlanner({ records, dispatch, toast }: PanelProps) {
  const isMobile = useIsMobile();
  // "Week starting" — Mon..Fri columns map onto the real dates of this week
  // when loaded to canvass. Defaults to the Monday of the selected planning
  // date's week (desk) / this week (field has no provider).
  const { date: selectedDate } = useSelectedDate();
  const [weekStart, setWeekStart] = useState(() => weekStartMonday(selectedDate));
  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const [stopsPerDay, setStopsPerDay] = useState(8);
  const [autoFillArea, setAutoFillArea] = useState("all");
  const [skippedCount, setSkippedCount] = useState<number | null>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const areas = useMemo(
    () => [...new Set(records.map((r) => r.area).filter(Boolean))].sort(),
    [records],
  );

  const dayRecords = useMemo(() => {
    const map: Record<string, DbRecord[]> = {};
    for (const d of LOCAL_DAYS) map[d] = [];
    for (const r of records) {
      if (r.dayAssigned && map[r.dayAssigned]) {
        map[r.dayAssigned].push(r);
      }
    }
    // Sort each day by score descending
    for (const d of LOCAL_DAYS) map[d].sort((a, b) => b.score - a.score);
    return map;
  }, [records]);

  const removeFromDay = (id: string) => {
    dispatch({ type: "BULK_ASSIGN_DAY", ids: [id], day: "" });
    toast("info", "Removed from day");
  };

  const clearDay = (day: string) => {
    const ids = dayRecords[day].map((r) => r.id);
    if (ids.length === 0) return;
    dispatch({ type: "BULK_ASSIGN_DAY", ids, day: "" });
    toast("info", `Cleared ${day}`);
  };

  const loadDayToCanvass = (day: string) => {
    const ids = dayRecords[day].map((r) => r.id);
    if (ids.length === 0) { toast("warning", `No records assigned to ${day}`); return; }
    const target = dates[day as keyof typeof dates] ?? todayISO();
    dispatch({ type: "DB_TO_CANVASS", ids, date: target });
    toast("success", `Loaded ${ids.length} ${day} records to canvass for ${target}`);
  };

  const handleAutoFillWeek = () => {
    const result = autoFillWeek(records, stopsPerDay, autoFillArea);
    if (result.assignments.length === 0) {
      toast("warning", "No unworked records with coordinates available to assign");
      setSkippedCount(result.skippedNoCoords);
      return;
    }
    for (const a of result.assignments) {
      dispatch({ type: "BULK_ASSIGN_DAY", ids: [a.id], day: a.day });
    }
    setSkippedCount(result.skippedNoCoords);
    toast("success", `Auto-filled ${result.assignments.length} records across the week`);
  };

  const handleClearAllAssignments = () => {
    const allAssignedIds = records.filter((r) => r.dayAssigned).map((r) => r.id);
    if (allAssignedIds.length === 0) { toast("info", "No assignments to clear"); return; }
    dispatch({ type: "BULK_ASSIGN_DAY", ids: allAssignedIds, day: "" });
    setSkippedCount(null);
    toast("info", `Cleared all ${allAssignedIds.length} day assignments`);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Auto-fill controls */}
      <div className="px-4 py-3 border-b border-line bg-page">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <label className="text-xs text-fg-muted">Week starting</label>
            <button
              type="button"
              onClick={() => setWeekStart((w) => addDays(w, -7))}
              className="px-1.5 py-1 rounded text-fg-muted hover:text-fg bg-surface border border-line text-xs"
              aria-label="Previous week"
            >
              ‹
            </button>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => { if (e.target.value) setWeekStart(weekStartMonday(e.target.value)); }}
              className="bg-surface border border-line rounded px-2 py-1 text-xs text-fg focus:outline-none focus:border-accent/50 [color-scheme:dark]"
              aria-label="Week starting (Monday)"
            />
            <button
              type="button"
              onClick={() => setWeekStart((w) => addDays(w, 7))}
              className="px-1.5 py-1 rounded text-fg-muted hover:text-fg bg-surface border border-line text-xs"
              aria-label="Next week"
            >
              ›
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-fg-muted">Stops per day</label>
            <input
              type="number"
              min={1}
              max={20}
              value={stopsPerDay || ""}
              onChange={(e) => setStopsPerDay(Number(e.target.value))}
              onBlur={() => setStopsPerDay((v) => Math.max(1, Math.min(20, v || 8)))}
              className="w-16 px-2 py-1 bg-surface border border-line rounded text-xs text-fg text-center focus:outline-none focus:border-accent/50"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-fg-muted">Area</label>
            <select
              value={autoFillArea}
              onChange={(e) => setAutoFillArea(e.target.value)}
              className="bg-surface border border-line rounded px-2 py-1 text-xs text-fg-2 focus:outline-none focus:border-accent/50"
            >
              <option value="all">All Areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <button
            onClick={handleAutoFillWeek}
            className="px-3 py-1.5 rounded-md bg-accent text-xs text-accent-on font-medium hover:bg-accent-strong transition-colors flex items-center gap-1.5"
          >
            <CalendarDays size={13} /> Auto-Fill Week
          </button>

          <button
            onClick={handleClearAllAssignments}
            className="px-3 py-1.5 rounded-md bg-surface border border-line text-xs text-fg-muted hover:text-danger-fg hover:border-danger/30 transition-colors flex items-center gap-1.5"
          >
            <Trash2 size={13} /> Clear All Assignments
          </button>

          {skippedCount !== null && skippedCount > 0 && (
            <span className="flex items-center gap-1 text-xs text-warn-fg">
              <AlertTriangle size={12} /> {skippedCount} records skipped (no coordinates)
            </span>
          )}
        </div>
      </div>

      {/* Day columns */}
      {isMobile ? (
        /* ---- Mobile: Vertical accordion ---- */
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {LOCAL_DAYS.map((day) => {
            const recs = dayRecords[day];
            const avgScore = recs.length > 0 ? Math.round(recs.reduce((s, r) => s + r.score, 0) / recs.length) : 0;
            const isOpen = expandedDay === day;
            return (
              <div key={day} className="bg-surface border border-line rounded-lg overflow-hidden">
                <button
                  onClick={() => setExpandedDay(isOpen ? null : day)}
                  className="w-full px-3 py-2.5 flex items-center justify-between bg-page"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-fg-strong">{day}</span>
                    <span className="text-[10px] text-fg-subtle">{dates[day].slice(5)}</span>
                    <span className="text-xs px-1.5 py-0.5 rounded-full bg-raised text-fg-muted">{recs.length}</span>
                    {recs.length > 0 && (
                      <span className={`text-xs font-bold ${scoreColor(avgScore)}`}>avg {avgScore}</span>
                    )}
                  </div>
                  {isOpen ? <ChevronUp size={14} className="text-fg-subtle" /> : <ChevronDown size={14} className="text-fg-subtle" />}
                </button>
                {isOpen && (
                  <div className="p-2 space-y-1.5">
                    {recs.length === 0 && (
                      <p className="text-xs text-fg-subtle text-center py-4">No records</p>
                    )}
                    {recs.map((r) => (
                      <div key={r.id} className="bg-page border border-line rounded-md px-2.5 py-2 flex items-center justify-between">
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-fg leading-tight block truncate">{r.businessName}</span>
                          <div className="flex items-center gap-2 mt-1">
                            <PriorityBadge priority={r.priority} />
                            <span className={`text-xs font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => removeFromDay(r.id)}
                          className="text-fg-subtle hover:text-danger-fg transition-all shrink-0 ml-2"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => loadDayToCanvass(day)}
                        className="flex-1 py-1.5 rounded bg-accent text-[11px] text-accent-on font-medium hover:bg-accent-strong transition-colors"
                      >
                        Load to Canvass
                      </button>
                      <button
                        onClick={() => clearDay(day)}
                        className="py-1.5 px-3 rounded bg-page text-[11px] text-fg-subtle hover:text-danger-fg hover:bg-danger/10 transition-colors"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ---- Desktop: 5-column grid ---- */
        <div className="flex-1 overflow-x-auto p-4">
          <div className="grid grid-cols-5 gap-3 h-full min-w-[900px]">
            {LOCAL_DAYS.map((day) => {
              const recs = dayRecords[day];
              const avgScore = recs.length > 0 ? Math.round(recs.reduce((s, r) => s + r.score, 0) / recs.length) : 0;
              return (
                <div key={day} className="flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
                  {/* Day header */}
                  <div className="px-3 py-2 border-b border-line bg-page">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-fg-strong">
                        {day} <span className="text-[10px] font-normal text-fg-subtle">{dates[day].slice(5)}</span>
                      </span>
                      <span className="text-xs text-fg-subtle">{recs.length} stops</span>
                    </div>
                    {recs.length > 0 && (
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] text-fg-subtle">Avg score:</span>
                        <span className={`text-xs font-bold ${scoreColor(avgScore)}`}>{avgScore}</span>
                      </div>
                    )}
                  </div>

                  {/* Cards */}
                  <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                    {recs.length === 0 && (
                      <p className="text-xs text-fg-subtle text-center py-4">No records</p>
                    )}
                    {recs.map((r) => (
                      <div key={r.id} className="bg-page border border-line rounded-md px-2.5 py-2 group">
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-xs font-medium text-fg leading-tight">{r.businessName}</span>
                          <button
                            onClick={() => removeFromDay(r.id)}
                            className="opacity-0 group-hover:opacity-100 text-fg-subtle hover:text-danger-fg transition-all shrink-0"
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <PriorityBadge priority={r.priority} />
                          <span className={`text-xs font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Day actions */}
                  <div className="px-2 py-2 border-t border-line flex flex-col gap-1">
                    <button
                      onClick={() => loadDayToCanvass(day)}
                      className="w-full py-1.5 rounded bg-accent text-[11px] text-accent-on font-medium hover:bg-accent-strong transition-colors"
                    >
                      Load to Canvass
                    </button>
                    <button
                      onClick={() => clearDay(day)}
                      className="w-full py-1 rounded bg-page text-[11px] text-fg-subtle hover:text-danger-fg hover:bg-danger/10 transition-colors"
                    >
                      Clear Day
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Geocoding Panel
// ===========================================================================

function GeocodingPanel({ records, geocoder, toast }: { records: DbRecord[]; geocoder: ReturnType<typeof useGeocoder>; toast: ToastFn }) {
  const missingCount = useMemo(
    () => records.filter((r) => !r.lat && !r.lng && (r.address || r.city)).length,
    [records],
  );
  const totalCoords = useMemo(() => records.filter((r) => r.lat && r.lng).length, [records]);

  if (missingCount === 0 && !geocoder.running) {
    return (
      <div className="bg-surface border border-line rounded-lg p-4">
        <div className="flex items-center gap-2">
          <MapPin size={16} className="text-ok-fg" />
          <span className="text-sm text-fg-2">
            All {totalCoords} records have coordinates
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
        <MapPin size={16} className="text-warn-fg" /> Geocoding
      </h3>
      <div className="bg-surface border border-line rounded-lg p-4 space-y-3">
        {geocoder.running ? (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-fg-2">
                Geocoding... {geocoder.done}/{geocoder.total}
              </span>
              <button
                onClick={() => { geocoder.cancel(); toast("info", "Geocoding cancelled"); }}
                className="px-3 py-1 rounded bg-danger text-xs text-danger-on hover:bg-danger-strong"
              >
                Cancel
              </button>
            </div>
            <div className="w-full bg-page rounded-full h-2">
              <div
                className="bg-accent h-2 rounded-full transition-all duration-300"
                style={{ width: `${geocoder.total > 0 ? (geocoder.done / geocoder.total) * 100 : 0}%` }}
              />
            </div>
            <div className="flex gap-4 text-xs text-fg-muted">
              <span className="text-ok-fg">{geocoder.found} found</span>
              <span className="text-danger-fg">{geocoder.failed} failed</span>
            </div>
          </>
        ) : (
          <>
            <div className="text-sm text-fg-2">
              <span className="text-warn-fg font-medium">{missingCount}</span> records missing coordinates
              {totalCoords > 0 && (
                <span className="text-fg-subtle ml-1">({totalCoords} already geocoded)</span>
              )}
            </div>
            <p className="text-xs text-fg-subtle">
              Uses OpenStreetMap Nominatim — ~1 record/sec due to rate limits.
              {missingCount > 60 && ` Estimated: ~${Math.ceil(missingCount / 60)} min.`}
            </p>
            <button
              onClick={async () => {
                const found = await geocoder.geocodeRecords(records);
                geocoder.reset();
                toast("success", `Geocoded ${found} of ${missingCount} records`);
              }}
              className="w-full py-2 rounded-lg bg-warn text-sm text-warn-on font-medium hover:bg-warn-strong transition-colors flex items-center justify-center gap-2"
            >
              <MapPin size={14} /> Geocode {missingCount} Records
            </button>
            {geocoder.done > 0 && !geocoder.running && (
              <div className="text-xs text-fg-muted">
                Last run: {geocoder.found} found, {geocoder.failed} failed
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// Import / Export Panel
// ===========================================================================

function ImportPanel({ records, dispatch, toast }: PanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importData, setImportData] = useState<DbRecord[] | null>(null);
  const [importFields, setImportFields] = useState<string[]>([]);
  const [importError, setImportError] = useState("");
  const [importFileType, setImportFileType] = useState<"json" | "csv" | null>(null);
  const geocoder = useGeocoder(dispatch);

  // --- filters for CSV export (reuse browse filters concept) ---
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<Set<DbPriority>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<DbStatus>>(new Set());

  const exportFiltered = useMemo(() => {
    const q = search.toLowerCase();
    return records.filter((r) => {
      if (q && !r.businessName.toLowerCase().includes(q) && !r.city.toLowerCase().includes(q)) return false;
      if (priorityFilter.size > 0 && !priorityFilter.has(r.priority)) return false;
      if (statusFilter.size > 0 && !statusFilter.has(r.status)) return false;
      return true;
    });
  }, [records, search, priorityFilter, statusFilter]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRawToDbRecords = useCallback((arr: Record<string, any>[]): DbRecord[] => {
    const now = new Date().toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return arr.map((item: any, idx: number) => ({
      id: item.id || `import-${Date.now()}-${idx}`,
      businessName: item.businessName || item.business_name || item.name || item.title || "Unknown",
      address: item.address || item.street || "",
      city: item.city || "",
      zip: item.zip || item.zipcode || item.postal_code || "",
      area: item.area || item.region || item.neighborhood || "",
      scrapedPhone: item.scrapedPhone || item.scraped_phone || item.phone || item.telephone || "",
      verifiedPhone: item.verifiedPhone || item.verified_phone || "",
      scrapedEmail: item.scrapedEmail || item.scraped_email || item.email || "",
      verifiedEmail: item.verifiedEmail || item.verified_email || "",
      website: item.website || item.url || "",
      type: item.type || item.category || item.cuisine || "",
      rating: Number(item.rating) || 0,
      reviews: Number(item.reviews) || Number(item.review_count) || 0,
      score: Number(item.score) || 70,
      priority: (item.priority as DbPriority) || "warm",
      status: (item.status as DbStatus) || "unworked",
      dayAssigned: item.dayAssigned || "",
      scrapedContactName: item.scrapedContactName || item.scraped_contact_name || item.contactName || item.contact_name || item.contact || "",
      verifiedContactName: item.verifiedContactName || item.verified_contact_name || "",
      scrapedContactTitle: item.scrapedContactTitle || item.scraped_contact_title || item.contactTitle || item.contact_title || "",
      verifiedContactTitle: item.verifiedContactTitle || item.verified_contact_title || "",
      notes: item.notes || "",
      menuLink: item.menuLink || item.menu_link || item.menu_url || "",
      cooldownDate: item.cooldownDate || "",
      droppedCount: Number(item.droppedCount) || 0,
      tags: Array.isArray(item.tags) ? item.tags : item.tags ? [item.tags] : [],
      lat: Number(item.lat) || Number(item.latitude) || 0,
      lng: Number(item.lng) || Number(item.longitude) || Number(item.lon) || 0,
      currentPOS: item.currentPOS || item.current_pos || "",
      contractExpiresDate: item.contractExpiresDate || item.contract_expires_date || "",
      referralSource: item.referralSource || item.referral_source || "",
      createdAt: item.createdAt || now,
      updatedAt: now,
    }));
  }, []);

  const processFile = useCallback((file: File) => {
    setImportError("");
    setImportData(null);
    setImportFields([]);
    setImportFileType(null);

    const isCSV = file.name.toLowerCase().endsWith(".csv");
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;

        if (isCSV) {
          const rows = parseCSV(text);
          if (rows.length === 0) {
            setImportError("No data rows found in CSV file");
            return;
          }
          const fields = Object.keys(rows[0]);
          setImportFields(fields);
          setImportFileType("csv");
          const mapped = mapRawToDbRecords(rows);
          setImportData(mapped);
        } else {
          const raw = JSON.parse(text);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const arr: any[] = Array.isArray(raw) ? raw : (raw as any).records ?? (raw as any).data ?? [];
          if (!Array.isArray(arr) || arr.length === 0) {
            setImportError("No records found in JSON file");
            return;
          }
          const fields = Object.keys(arr[0]);
          setImportFields(fields);
          setImportFileType("json");
          const mapped = mapRawToDbRecords(arr);
          setImportData(mapped);
        }
      } catch {
        setImportError(isCSV ? "Failed to parse CSV file. Check format and encoding." : "Failed to parse JSON file. Ensure valid JSON array.");
      }
    };
    reader.readAsText(file);
  }, [mapRawToDbRecords]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  }, [processFile]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const doImport = () => {
    if (!importData) return;
    const missingCoords = importData.filter((r) => !r.lat && !r.lng && (r.address || r.city)).length;
    dispatch({ type: "ADD_DB_RECORDS", records: importData });
    if (missingCoords > 0) {
      toast("info", `Imported ${importData.length} records — ${missingCoords} need geocoding`);
    } else {
      toast("success", `Imported ${importData.length} records (all geocoded)`);
    }
    setImportData(null);
    setImportFields([]);
    setImportFileType(null);
  };

  const exportCSV = () => {
    if (exportFiltered.length === 0) { toast("warning", "No records to export"); return; }

    const headers = [
      "businessName","address","city","zip","area",
      "scrapedPhone","verifiedPhone","scrapedEmail","verifiedEmail",
      "website","type","rating","reviews","score","priority","status","dayAssigned",
      "scrapedContactName","verifiedContactName","scrapedContactTitle","verifiedContactTitle",
      "notes","menuLink","tags",
    ];
    const rows = exportFiltered.map((r) =>
      headers.map((h) => {
        const val = (r as unknown as Record<string, unknown>)[h];
        if (Array.isArray(val)) return `"${val.join(";")}"`;
        if (typeof val === "string" && (val.includes(",") || val.includes('"') || val.includes("\n")))
          return `"${val.replace(/"/g, '""')}"`;
        return val ?? "";
      }).join(","),
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `db-records-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast("success", `Exported ${exportFiltered.length} records as CSV`);
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-6">
      {/* Curated enrichment import — safe INSERT-only path */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-2 flex items-center gap-2">
          <FileJson size={16} className="text-ok-fg" /> Curated leads (enriched)
        </h3>
        <p className="text-xs text-fg-subtle mb-3">
          Import a curated JSON lead export. Dedupes by name (never overwrites your
          edits) and keeps the review/tenure/license signals. This is the recommended import.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CuratedImportButton />
          <RerankButton />
          <MetadataBackfillButton />
        </div>
      </div>

      {/* Generic import section (legacy JSON/CSV mapping) */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
          <FileJson size={16} className="text-accent-fg" /> Import Records (JSON / CSV)
        </h3>

        {/* Drop zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
            dragOver
              ? "border-accent bg-accent-soft"
              : "border-line hover:border-line-strong bg-surface"
          }`}
        >
          <Upload size={32} className="mx-auto mb-2 text-fg-subtle" />
          <p className="text-sm text-fg-2">Drop a JSON or CSV file here or click to browse</p>
          <p className="text-xs text-fg-subtle mt-1">Accepts JSON arrays or CSV files with header row</p>
          <input ref={fileRef} type="file" accept=".json,.csv" onChange={handleFileChange} className="hidden" />
        </div>

        {importError && (
          <p className="mt-2 text-xs text-danger-fg">{importError}</p>
        )}

        {/* Preview */}
        {importData && (
          <div className="mt-4 bg-surface border border-line rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-fg-strong">
                {importData.length} records ready to import
                {importFileType && (
                  <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-medium bg-accent-soft text-accent-fg uppercase">
                    {importFileType}
                  </span>
                )}
              </span>
              <button onClick={() => { setImportData(null); setImportFields([]); setImportFileType(null); }} className="text-xs text-fg-subtle hover:text-fg-2">
                Clear
              </button>
            </div>

            {/* Field mapping */}
            <div>
              <span className="text-[10px] text-fg-subtle uppercase tracking-wider">Fields detected</span>
              <div className="flex flex-wrap gap-1 mt-1">
                {importFields.map((f) => (
                  <span key={f} className="px-2 py-0.5 rounded bg-page text-[11px] text-fg-muted border border-line">
                    {f}
                  </span>
                ))}
              </div>
            </div>

            {/* Preview table of first 5 records */}
            <div>
              <span className="text-[10px] text-fg-subtle uppercase tracking-wider">Preview (first {Math.min(5, importData.length)})</span>
              <div className="mt-1 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line">
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Name</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">City</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Area</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Type</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Priority</th>
                      <th className="text-right py-1.5 px-2 text-fg-subtle font-medium">Score</th>
                      <th className="text-right py-1.5 px-2 text-fg-subtle font-medium">Rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importData.slice(0, 5).map((r) => (
                      <tr key={r.id} className="border-b border-line/50 hover:bg-page">
                        <td className="py-1.5 px-2 text-fg font-medium truncate max-w-[200px]">{r.businessName}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.city || "-"}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.area || "-"}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.type || "-"}</td>
                        <td className="py-1.5 px-2"><PriorityBadge priority={r.priority} /></td>
                        <td className="py-1.5 px-2 text-right">
                          <span className={`font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-fg-muted">{r.rating.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <button
              onClick={doImport}
              className="w-full py-2 rounded-lg bg-accent text-sm text-accent-on font-medium hover:bg-accent-strong transition-colors"
            >
              Import {importData.length} Records
            </button>
          </div>
        )}
      </div>

      {/* Geocoding section */}
      <GeocodingPanel records={records} geocoder={geocoder} toast={toast} />

      {/* Export section */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
          <Download size={16} className="text-ok-fg" /> Export Records (CSV)
        </h3>

        <div className="bg-surface border border-line rounded-lg p-4 space-y-3">
          {/* Quick filter for export */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Filter by name or city..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="px-2.5 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50 w-48"
            />
            {DB_PRIORITY_ORDER.map((p) => (
              <button
                key={p}
                onClick={() => setPriorityFilter((prev) => { const s = new Set(prev); if (s.has(p)) s.delete(p); else s.add(p); return s; })}
                className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                  priorityFilter.has(p)
                    ? `${PRIORITY_CONFIG[p].bg} ${PRIORITY_CONFIG[p].color}`
                    : "bg-page text-fg-subtle hover:text-fg-2"
                }`}
              >
                {PRIORITY_CONFIG[p].label}
              </button>
            ))}
            {(Object.keys(DB_STATUS_LABELS) as DbStatus[]).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter((prev) => { const s = new Set(prev); if (s.has(st)) s.delete(st); else s.add(st); return s; })}
                className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                  statusFilter.has(st)
                    ? `${STATUS_COLORS[st]}`
                    : "bg-page text-fg-subtle hover:text-fg-2"
                }`}
              >
                {DB_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-fg-muted">{exportFiltered.length} records will be exported</span>
            <button
              onClick={exportCSV}
              className="px-4 py-2 rounded-lg bg-ok text-sm text-ok-on font-medium hover:bg-ok-strong transition-colors flex items-center gap-1.5"
            >
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
