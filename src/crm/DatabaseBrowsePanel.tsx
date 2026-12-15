import { useState, useMemo, useRef, useEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Search, X, ChevronDown, Trash2, Tag, ClipboardList, CalendarDays, AlertTriangle, Ban, Filter } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { RecordRow } from "./DatabaseCard";
import FilterSheet from "./FilterSheet";
import { useSelectedDate } from "../store/SelectedDateContext";
import type { DbRecord, DbPriority, DbStatus } from "../types/prospect";
import { DB_STATUS_LABELS, effectiveScore } from "../types/prospect";
import { tierRank } from "./tierDisplay";

// ---------------------------------------------------------------------------
import { LOCAL_DAYS, isOnCooldown } from "./dbShared";
import type { ToastFn, PanelProps } from "./dbShared";

export function BrowsePanel({ records, dispatch, toast, mode }: PanelProps) {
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
