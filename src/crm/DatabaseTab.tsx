// Database tab: browse, filter, sort and bulk-act on the scraped prospect corpus.
import { useState, useMemo } from "react";
import { Search, X, ChevronDown, Upload, CalendarDays, Map, Database, Route } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import MapPanel from "./MapPanel";
import OutscraperPanel from "./OutscraperPanel";
import AiPriorityPanel from "./AiPriorityPanel";
import CorridorPlannerPanel from "./CorridorPlannerPanel";
import ScopeSelector from "./ScopeSelector";
import { useUiMode } from "../hooks/useUiMode";
import { BrowsePanel } from "./DatabaseBrowsePanel";
import { WeekPlanner } from "./DatabaseWeekPlanner";
import { ImportPanel } from "./DatabaseImportPanel";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type SubTab = "browse" | "planner" | "map" | "outscraper" | "import" | "corridor";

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
