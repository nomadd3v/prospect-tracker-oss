// Canvass tab: today's queue, follow-ups, completed stops, add-stop and run building.
import { useState, useMemo, useEffect, useCallback } from "react";
import {
  ChevronDown,
  ClipboardList,
  CheckCircle2,
  Clock,
  Plus,
  Flag,
  Navigation,
  Package,
  Mic,
  Inbox,
} from "lucide-react";
import EndDayModal from "./EndDayModal";
import TranscriptPanel from "./TranscriptPanel";
import PlaudInbox from "./PlaudInbox";
import BuildRunModal from "./canvass/BuildRunModal";
import QueuePanel from "./canvass/QueuePanel";
import FollowUpPanel from "./canvass/FollowUpPanel";
import CompletedPanel from "./canvass/CompletedPanel";
import AddStopPanel from "./canvass/AddStopPanel";
import VoiceMemoFab from "./media/VoiceMemoFab";
import { useSelectedDate } from "../store/SelectedDateContext";
import DateSelector from "../components/ui/DateSelector";
import { localTodayStr } from "../lib/date";
import { filterDraftsByVariant } from "../lib/plaudIngest";
import { getSupabase } from "../lib/supabase";
import { useProspects } from "../store/ProspectStore";
import { useScopedRecords } from "../hooks/useScopedRecords";
import { useToast } from "../components/ui/Toast";
import { useFeatures } from "../hooks/useFeature";
import {
  CANVASS_ACTIVE_STATUSES,
} from "../types/prospect";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type SubTab = "queue" | "followup" | "completed" | "add";

const SUB_TABS: { key: SubTab; label: string; icon: typeof ClipboardList }[] = [
  { key: "queue", label: "Today's Queue", icon: ClipboardList },
  { key: "followup", label: "Follow-Ups", icon: Clock },
  { key: "completed", label: "Completed", icon: CheckCircle2 },
  { key: "add", label: "Add Stop", icon: Plus },
];

// ConvertModal is extracted to ./ConvertModal.tsx so RouteTab can share it.
// EndDayModal is extracted to ./EndDayModal.tsx (and ./endDay.ts for helpers).
// BuildRunModal, QueuePanel, FollowUpPanel, CompletedPanel, and AddStopPanel
// live in ./canvass/*.tsx.

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export default function CanvassTab({ onNavigate }: { onNavigate?: (tab: "leads" | "canvass" | "today" | "database" | "route" | "analytics" | "settings") => void }) {
  const [activeTab, setActiveTab] = useState<SubTab>("queue");
  const [showEndDay, setShowEndDay] = useState(false);
  const [showBuildRun, setShowBuildRun] = useState(false);
  const [canvassMoreOpen, setCanvassMoreOpen] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [showPlaudInbox, setShowPlaudInbox] = useState(false);
  const [plaudPending, setPlaudPending] = useState(0);
  const feature = useFeatures();
  const showPlaud = feature("plaud");
  const { canvassStops, dispatch } = useProspects();
  // Selected planning date: desk mounts SelectedDateProvider (isProvided) and
  // shows the selector; field has no provider and stays today-only.
  const { date: selectedDate, setDate: setSelectedDate, isProvided: dateSelectable } = useSelectedDate();
  const isToday = selectedDate === localTodayStr();

  // Pending Plaud-draft count for the Inbox badge. Refreshed on mount + on close.
  // Must use the SAME same-day predicate the field Inbox displays with
  // (filterDraftsByVariant) — a head-count of ALL pending rows would show a
  // nonzero badge over an empty same-day inbox once older drafts accumulate
  // for the desk backlog.
  const refreshPlaudPending = useCallback(() => {
    const client = getSupabase();
    if (!client || !showPlaud) return;
    void client
      .from("plaud_drafts")
      .select("id, recorded_at")
      .eq("status", "pending")
      .then(({ data }) => {
        const rows = (data ?? []) as { id: string; recorded_at: string | null }[];
        setPlaudPending(filterDraftsByVariant(rows, "same-day").length);
      });
  }, [showPlaud]);
  useEffect(() => { refreshPlaudPending(); }, [refreshPlaudPending]);
  // Build Today picks today's auto-stops; respect active list scope.
  //
  const scopedRecords = useScopedRecords();
  const dbRecords = useMemo(() => scopedRecords.filter((r) => !r.inactive), [scopedRecords]);
  const { toast } = useToast();

  const todayAllStops = useMemo(
    () => canvassStops.filter((s) => s.date === selectedDate),
    [canvassStops, selectedDate]
  );

  const todayActiveStops = useMemo(
    () => todayAllStops.filter((s) => CANVASS_ACTIVE_STATUSES.includes(s.status)),
    [todayAllStops]
  );

  function openGoogleMapsRoute() {
    if (todayActiveStops.length === 0) {
      toast("warning", "No active stops to route");
      return;
    }
    // Build Google Maps directions URL with waypoints
    const stops = todayActiveStops.map((s) =>
      encodeURIComponent(`${s.name} ${s.address} ${s.city} ${s.state} ${s.zip}`.trim())
    );
    const origin = stops[0];
    const destination = stops[stops.length - 1];
    const waypoints = stops.length > 2 ? stops.slice(1, -1).join("|") : "";
    let url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}`;
    if (waypoints) url += `&waypoints=${waypoints}`;
    url += "&travelmode=driving";
    window.open(url, "_blank");
  }

  return (
    <div className="space-y-4 pb-24">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2">
        {dateSelectable && (
          <DateSelector value={selectedDate} onChange={setSelectedDate} label="Day" />
        )}
        <div className="flex items-center gap-1 bg-surface border border-line rounded-lg p-1 overflow-x-auto max-w-full">
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            const label = tab.key === "queue" && !isToday ? `${selectedDate} Queue` : tab.label;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors shrink-0 ${
                  isActive
                    ? "bg-accent-soft text-accent-fg"
                    : "text-fg-muted hover:text-fg hover:bg-raised"
                }`}
              >
                <Icon size={14} />
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {feature("maps_route") && <button
            onClick={openGoogleMapsRoute}
            disabled={todayActiveStops.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-info-fg hover:text-info-fg bg-info-soft border border-info/20 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Navigation size={14} />
            Maps Route
          </button>}
          {feature("process_transcript") && <button
            onClick={() => setShowTranscript(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-accent-fg hover:text-accent-fg bg-accent-soft border border-accent/20 rounded-lg transition-colors"
          >
            <Mic size={14} />
            Process Transcript
          </button>}
          {showPlaud && <button
            onClick={() => setShowPlaudInbox(true)}
            className="relative flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-accent-fg hover:text-accent-fg bg-accent-soft border border-accent/20 rounded-lg transition-colors"
          >
            <Inbox size={14} />
            Plaud Inbox
            {plaudPending > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-accent text-accent-on text-[10px] leading-none">{plaudPending}</span>
            )}
          </button>}
          {(
            <div className="relative">
              <button
                onClick={() => setCanvassMoreOpen((o) => !o)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-fg-muted hover:text-fg bg-surface border border-line rounded-lg transition-colors"
              >
                More <ChevronDown size={12} />
              </button>
              {canvassMoreOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setCanvassMoreOpen(false)} />
                  <div
                    className="absolute right-0 top-full mt-1 z-20 rounded-lg shadow-xl min-w-[140px] py-1"
                    style={{ background: "var(--c-surface)", border: "1px solid var(--c-line)" }}
                  >
                    {feature("build_run") && <button
                      onClick={() => { setShowBuildRun(true); setCanvassMoreOpen(false); }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-xs text-fg-2 hover:text-fg-strong hover:bg-accent-soft transition-colors"
                    >
                      <Package size={13} className="text-accent-fg" /> Build Run
                    </button>}
                    <button
                      onClick={() => { setShowEndDay(true); setCanvassMoreOpen(false); }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-xs text-fg-2 hover:text-fg-strong hover:bg-accent-soft transition-colors"
                    >
                      <Flag size={13} className="text-hot-fg" /> End Day
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Panel content */}
      {activeTab === "queue" && <QueuePanel onNavigate={onNavigate} />}
      {activeTab === "followup" && <FollowUpPanel />}
      {activeTab === "completed" && <CompletedPanel />}
      {activeTab === "add" && <AddStopPanel />}

      {/* End Day Modal */}
      {showEndDay && (
        <EndDayModal
          stopsToday={todayAllStops}
          today={selectedDate}
          onClose={() => setShowEndDay(false)}
        />
      )}

      {/* Build Run Modal */}
      {feature("build_run") && showBuildRun && (
        <BuildRunModal
          onClose={() => setShowBuildRun(false)}
          dbRecords={dbRecords}
          dispatch={dispatch}
          toast={toast}
        />
      )}

      {/* Pull records picker — field working set only */}

      {/* Process Transcript */}
      {showTranscript && <TranscriptPanel onClose={() => setShowTranscript(false)} />}
      {/* Plaud Inbox — review agent-pulled drafts; refresh the badge on close. */}
      {showPlaudInbox && (
        <PlaudInbox onClose={() => { setShowPlaudInbox(false); refreshPlaudPending(); }} />
      )}

      {/* Field voice memo + storefront photo — one tap to record. */}
      <VoiceMemoFab />
    </div>
  );
}
