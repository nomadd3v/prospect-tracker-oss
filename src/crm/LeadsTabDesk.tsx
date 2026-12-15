// Desk Leads tab: Kanban pipeline plus list view, stat cards, and lead drawer.
import { useState, useMemo, useCallback, useRef, type DragEvent } from "react";
import {
  Plus,
  Search,
  X,
  Building2,
  Filter,
  LayoutGrid,
  List,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import { useIsMobile } from "../hooks/useIsMobile";
import type { ProspectLead, Stage, Priority } from "../types/prospect";
import { useUiMode } from "../hooks/useUiMode";
import { StatCards } from "./leads/StatCards";
import { KanbanBoard } from "./leads/KanbanBoard";
import { ListView } from "./leads/ListView";
import { NewLeadModal } from "./leads/NewLeadModal";
import { LeadDetailDrawer } from "./leads/LeadDetailDrawer";
import { PRIORITY_CONFIG, ALL_STAGES } from "./leads/stageConfig";

// ---------------------------------------------------------------------------
// LeadsTabDesk — full pipeline management surface (desk build).
// Assembled from the src/crm/leads/ modules.
// Includes: Kanban board (drag-and-drop pipeline grooming), Board/List view
// toggle.
// ---------------------------------------------------------------------------

export default function LeadsTabDesk() {
  const { leads, followUps, dispatch } = useProspects();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const { mode } = useUiMode();
  // View state — Simple mode forces list view
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const effectiveView = mode === "simple" ? "list" : view;
  const [showNewModal, setShowNewModal] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<Priority | "all">("all");
  const [stageFilter, setStageFilter] = useState<Stage | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");

  // List sorting
  const [sortKey, setSortKey] = useState("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // Drag-and-drop
  const dragIdRef = useRef<string | null>(null);

  // Derived: unique sources from leads
  const activeSources = useMemo(() => {
    const set = new Set(leads.map((l) => l.source).filter(Boolean));
    return Array.from(set).sort();
  }, [leads]);

  // Filter logic
  const filteredLeads = useMemo(() => {
    let result = leads;

    // Search
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((l) =>
        l.name.toLowerCase().includes(q) ||
        l.contact.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q)
      );
    }

    // Priority
    if (priorityFilter !== "all") {
      result = result.filter((l) => l.priority === priorityFilter);
    }

    // Stage
    if (stageFilter !== "all") {
      result = result.filter((l) => l.stage === stageFilter);
    }

    // Source
    if (sourceFilter !== "all") {
      result = result.filter((l) => l.source === sourceFilter);
    }


    return result;
  }, [leads, search, priorityFilter, stageFilter, sourceFilter]);

  // Sorted leads for list view
  const sortedLeads = useMemo(() => {
    const sorted = [...filteredLeads];
    sorted.sort((a, b) => {
      let aVal: string | number = "";
      let bVal: string | number = "";

      switch (sortKey) {
        case "name": aVal = a.name.toLowerCase(); bVal = b.name.toLowerCase(); break;
        case "contact": aVal = a.contact.toLowerCase(); bVal = b.contact.toLowerCase(); break;
        case "stage": {
          const order: Record<Stage, number> = { new: 0, visited: 1, fixes: 2, interested: 3, quoted: 4, won: 5, lost: 6 };
          aVal = order[a.stage]; bVal = order[b.stage]; break;
        }
        case "priority": {
          const order: Record<Priority, number> = { hot: 0, warm: 1, cold: 2 };
          aVal = order[a.priority]; bVal = order[b.priority]; break;
        }
        case "value": aVal = a.value; bVal = b.value; break;
        case "city": aVal = a.city.toLowerCase(); bVal = b.city.toLowerCase(); break;
        case "followUpDate": aVal = a.followUpDate || "z"; bVal = b.followUpDate || "z"; break;
        case "lastContact": aVal = a.lastContact || ""; bVal = b.lastContact || ""; break;
      }

      if (aVal < bVal) return sortDir === "asc" ? -1 : 1;
      if (aVal > bVal) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [filteredLeads, sortKey, sortDir]);

  // Leads grouped by stage for Kanban
  const kanbanGroups = useMemo(() => {
    const groups: Record<Stage, ProspectLead[]> = {
      new: [], visited: [], fixes: [], interested: [], quoted: [], won: [], lost: [],
    };
    for (const lead of filteredLeads) {
      if (groups[lead.stage]) groups[lead.stage].push(lead);
    }
    return groups;
  }, [filteredLeads]);

  // Selected lead for detail
  const detailLead = useMemo(() => leads.find((l) => l.id === detailId) ?? null, [leads, detailId]);

  // Handlers
  const handleSort = useCallback((key: string) => {
    setSortDir((d) => (sortKey === key ? (d === "asc" ? "desc" : "asc") : "asc"));
    setSortKey(key);
  }, [sortKey]);

  const handleDragStart = useCallback((e: DragEvent, id: string) => {
    dragIdRef.current = id;
    e.dataTransfer.effectAllowed = "move";
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.style.opacity = "0.5";
      // Reset opacity on drag end
      const el = e.currentTarget;
      const resetOpacity = () => { el.style.opacity = "1"; el.removeEventListener("dragend", resetOpacity); };
      el.addEventListener("dragend", resetOpacity);
    }
  }, []);

  const handleDrop = useCallback((stage: Stage) => {
    const id = dragIdRef.current;
    if (!id) return;
    const lead = leads.find((l) => l.id === id);
    if (!lead || lead.stage === stage) { dragIdRef.current = null; return; }
    dispatch({ type: "MOVE_STAGE", id, stage });
    toast("success", `${lead.name} moved to ${stage}`);
    dragIdRef.current = null;
  }, [leads, dispatch, toast]);

  const handleCreateLead = useCallback((lead: Omit<ProspectLead, "id" | "activities" | "followUps" | "createdAt" | "updatedAt">) => {
    dispatch({ type: "ADD_LEAD", lead });
    setShowNewModal(false);
    toast("success", `Lead "${lead.name}" created`);
  }, [dispatch, toast]);

  const [leadsFiltersOpen, setLeadsFiltersOpen] = useState(false);
  const activeFilterCount = [priorityFilter !== "all", stageFilter !== "all", sourceFilter !== "all"].filter(Boolean).length;
  const hasActiveFilters = search || activeFilterCount > 0;

  const clearFilters = () => {
    setSearch("");
    setPriorityFilter("all");
    setStageFilter("all");
    setSourceFilter("all");
  };

  return (
    // No self-padding here — the only mount point is the desk sidebar shell's
    // content wrapper (ProspectTracker.tsx), which already supplies p-6.
    // AnalyticsTab/SettingsTab/PlaudInbox(inline) rely on that same wrapper
    // padding, so it stays; this tab was the one double-padding.
    // DatabaseTab manages its own full-bleed
    // internal padding and is unaffected either way.
    <div className="space-y-4">
      {/* Stat Cards */}
      <StatCards leads={leads} followUps={followUps} />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Search */}
        <div className="relative w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[200px] sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
          <input
            className="w-full bg-surface border border-line rounded-lg pl-9 pr-3 py-2 text-[12px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search leads..."
          />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg-2">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filters trigger */}
        <button
          onClick={() => setLeadsFiltersOpen(true)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] transition-colors ${
            activeFilterCount > 0
              ? "bg-accent-soft border border-accent/30 text-accent-fg hover:bg-accent/20"
              : "bg-surface border border-line text-fg-2 hover:text-fg-strong"
          }`}
        >
          <Filter className="w-3.5 h-3.5" />
          Filters
          {activeFilterCount > 0 && (
            <span className="w-4 h-4 rounded-full bg-accent text-accent-on text-[9px] flex items-center justify-center font-medium">
              {activeFilterCount}
            </span>
          )}
        </button>

        {hasActiveFilters && !leadsFiltersOpen && (
          <button onClick={clearFilters} className="text-[11px] text-accent-fg hover:text-accent-fg flex items-center gap-1">
            <X className="w-3 h-3" /> Clear
          </button>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* View toggle (Advanced mode only) */}
        {mode === "advanced" && (
          <div className="flex items-center bg-page border border-line rounded-lg overflow-hidden">
            <button
              onClick={() => setView("kanban")}
              className={`px-3 py-1.5 text-[11px] flex items-center gap-1.5 transition-colors ${effectiveView === "kanban" ? "bg-accent-soft text-accent-fg" : "text-fg-subtle hover:text-fg-2"}`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Board
            </button>
            <button
              onClick={() => setView("list")}
              className={`px-3 py-1.5 text-[11px] flex items-center gap-1.5 transition-colors ${effectiveView === "list" ? "bg-accent-soft text-accent-fg" : "text-fg-subtle hover:text-fg-2"}`}
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
          </div>
        )}

        {/* New Lead */}
        <button
          onClick={() => setShowNewModal(true)}
          className="px-4 py-2 bg-accent hover:bg-accent/80 text-accent-on text-[12px] font-medium rounded-lg transition-colors flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> New Lead
        </button>
      </div>

      {/* Results count */}
      {hasActiveFilters && (
        <p className="text-[11px] text-fg-subtle">
          Showing {filteredLeads.length} of {leads.length} leads
        </p>
      )}

      {/* Views */}
      {effectiveView === "kanban" ? (
        <KanbanBoard
          kanbanGroups={kanbanGroups}
          onOpen={(id) => setDetailId(id)}
          onDragStart={handleDragStart}
          onDrop={handleDrop}
        />
      ) : (
        <ListView
          leads={sortedLeads}
          onOpen={(id) => setDetailId(id)}
          sortKey={sortKey}
          sortDir={sortDir}
          onSort={handleSort}
          isMobile={isMobile}
        />
      )}

      {/* Empty state */}
      {leads.length === 0 && (
        <div className="text-center py-16">
          <Building2 className="w-10 h-10 text-fg-subtle mx-auto mb-3" />
          <p className="text-[15px] text-fg-muted mb-1">No leads yet</p>
          <p className="text-[12px] text-fg-subtle mb-4">Create your first lead to get started</p>
          <button
            onClick={() => setShowNewModal(true)}
            className="px-4 py-2 bg-accent hover:bg-accent/80 text-accent-on text-[12px] font-medium rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> New Lead
          </button>
        </div>
      )}

      {/* Leads Filter Sheet */}
      {leadsFiltersOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-scrim" onClick={() => setLeadsFiltersOpen(false)} />
          <div
            className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl bg-surface border-t border-line"
            style={{ paddingBottom: "var(--sab)" }}
          >
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-10 h-1 rounded-full bg-hover" />
            </div>
            <div className="px-5 pb-2 max-h-[72vh] overflow-y-auto space-y-5">
              <h3 className="text-base font-semibold text-fg pt-1">Filter Leads</h3>

              {/* Priority */}
              <div>
                <p className="text-xs text-fg-subtle uppercase tracking-wider mb-3">Priority</p>
                <div className="flex flex-wrap gap-2">
                  {(["all", "hot", "warm", "cold"] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => setPriorityFilter(p === "all" ? "all" : p as Priority)}
                      className={`min-h-[44px] px-5 rounded-xl text-sm font-medium transition-colors border ${
                        priorityFilter === p
                          ? "bg-accent-soft text-accent-fg border-accent/30"
                          : "bg-page text-fg-2 border-line active:bg-raised"
                      }`}
                    >
                      {p === "all" ? "All" : PRIORITY_CONFIG[p].label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Stage */}
              <div>
                <p className="text-xs text-fg-subtle uppercase tracking-wider mb-3">Stage</p>
                <div className="flex flex-wrap gap-2">
                  {(["all" as const, ...ALL_STAGES.map((s) => s.key)]).map((sk) => {
                    const stage = ALL_STAGES.find((s) => s.key === sk);
                    return (
                      <button
                        key={sk}
                        onClick={() => setStageFilter(sk === "all" ? "all" : sk as Stage)}
                        className={`min-h-[44px] px-5 rounded-xl text-sm font-medium transition-colors border ${
                          stageFilter === sk
                            ? "bg-accent-soft text-accent-fg border-accent/30"
                            : "bg-page text-fg-2 border-line active:bg-raised"
                        }`}
                      >
                        {sk === "all" ? "All Stages" : stage?.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Source */}
              {activeSources.length > 0 && (
                <div>
                  <p className="text-xs text-fg-subtle uppercase tracking-wider mb-3">Source</p>
                  <select
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    className="w-full bg-page border border-line rounded-xl px-4 py-3 text-sm text-fg-2"
                  >
                    <option value="all">All Sources</option>
                    {activeSources.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-5 py-4 border-t border-line">
              <button
                onClick={() => { clearFilters(); }}
                className="min-h-[44px] px-4 text-sm text-fg-muted hover:text-fg transition-colors"
              >
                Clear All
              </button>
              <button
                onClick={() => setLeadsFiltersOpen(false)}
                className="min-h-[44px] px-8 bg-accent hover:bg-accent-strong text-accent-on text-sm font-medium rounded-xl transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </>
      )}

      {/* Modals / Drawers */}
      {showNewModal && <NewLeadModal onClose={() => setShowNewModal(false)} onSave={handleCreateLead} />}
      {detailLead && (
        <LeadDetailDrawer
          lead={detailLead}
          onClose={() => setDetailId(null)}
          dispatch={dispatch}
          toast={toast}
        />
      )}
    </div>
  );
}
