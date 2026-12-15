// "Follow-Ups" panel, used by CanvassTab. Self-contained: owns its own data
// via useProspects/useToast. StatusBadge/STATUS_COLORS/formatDate are
// colocated here since this panel is their only consumer.

import { useState, useMemo } from "react";
import {
  MapPin,
  StickyNote,
  CalendarDays,
  Clock,
  Plus,
  AlertCircle,
} from "lucide-react";
import { useProspects } from "../../store/ProspectStore";
import { useToast } from "../../components/ui/Toast";
import type { CanvassStop, CanvassStatus } from "../../types/prospect";
import {
  CANVASS_FOLLOWUP_STATUSES,
  CANVASS_STATUS_LABELS,
} from "../../types/prospect";
import { TODAY } from "./shared";
import { useSelectedDate } from "../../store/SelectedDateContext";

const STATUS_COLORS: Record<CanvassStatus, string> = {
  not_visited: "bg-raised text-fg-2",
  no_answer: "bg-warn-soft text-warn-fg",
  not_interested: "bg-danger-soft text-danger-fg",
  come_back: "bg-accent-soft text-accent-fg",
  dmu_unavailable: "bg-hot-soft text-hot-fg",
  dropped_folder: "bg-ok-soft text-ok-fg",
  converted: "bg-ok-soft text-ok-fg",
  wrong_type: "bg-raised text-fg-muted",
  permanently_closed: "bg-danger-soft text-danger-fg",
  duplicate: "bg-raised text-fg-muted",
  already_customer: "bg-alt-soft text-alt-fg",
};

function formatDate(d: string): string {
  if (!d) return "";
  const [y, m, day] = d.split("-");
  return `${parseInt(m)}/${parseInt(day)}/${y}`;
}

function StatusBadge({ status }: { status: CanvassStatus }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[status]}`}>
      {CANVASS_STATUS_LABELS[status]}
    </span>
  );
}

/** Due and upcoming follow-ups across stops. */
export default function FollowUpPanel() {
  const { canvassStops, dispatch } = useProspects();
  const { toast } = useToast();
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const { date: queueDate } = useSelectedDate();
  const [rescheduleDate, setRescheduleDate] = useState(TODAY);
  const [expandedNotes, setExpandedNotes] = useState<string | null>(null);

  const followUpStops = useMemo(
    () => canvassStops.filter((s) => CANVASS_FOLLOWUP_STATUSES.includes(s.status)),
    [canvassStops]
  );

  const overdue = followUpStops
    .filter((s) => s.followUpDate && s.followUpDate < TODAY)
    .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
  const upcoming = followUpStops
    .filter((s) => !s.followUpDate || s.followUpDate >= TODAY)
    .sort((a, b) => (a.followUpDate || "9999").localeCompare(b.followUpDate || "9999"));

  function handleAddToQueue(stop: CanvassStop) {
    dispatch({
      type: "UPDATE_STOP",
      id: stop.id,
      updates: { date: queueDate, status: "not_visited" as CanvassStatus },
    });
    toast("success", `${stop.name} added to ${queueDate === TODAY ? "today's" : queueDate} queue`);
  }

  function handleReschedule(id: string) {
    dispatch({
      type: "UPDATE_STOP",
      id,
      updates: { followUpDate: rescheduleDate },
    });
    setRescheduleId(null);
    toast("info", `Follow-up rescheduled to ${formatDate(rescheduleDate)}`);
  }

  function renderGroup(title: string, stops: CanvassStop[], isOverdue: boolean) {
    if (stops.length === 0) return null;
    return (
      <div className="space-y-2">
        <h3 className={`text-sm font-medium ${isOverdue ? "text-danger-fg" : "text-fg-2"} flex items-center gap-2`}>
          {isOverdue && <AlertCircle size={14} />}
          {title} ({stops.length})
        </h3>
        {stops.map((stop) => (
          <div
            key={stop.id}
            className={`bg-surface border rounded-lg p-4 ${
              isOverdue ? "border-danger/30" : "border-line"
            }`}
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm font-semibold text-fg-strong">{stop.name}</span>
                  <StatusBadge status={stop.status} />
                </div>
                <div className="flex items-center gap-1 text-xs text-fg-muted">
                  <MapPin size={12} />
                  {stop.address}{stop.city ? `, ${stop.city}` : ""}
                </div>
                {stop.followUpDate && (
                  <div className="flex items-center gap-1 text-xs mt-1 text-fg-subtle">
                    <CalendarDays size={12} />
                    Follow-up: {formatDate(stop.followUpDate)}
                  </div>
                )}
                {stop.notesLog.length > 0 && (
                  <p className="text-xs text-fg-subtle mt-1">
                    Last note: {stop.notesLog[0].text}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 mt-3 pt-3 border-t border-line">
              <button
                onClick={() => { setRescheduleId(rescheduleId === stop.id ? null : stop.id); setRescheduleDate(TODAY); }}
                className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-fg bg-page border border-line rounded transition-colors"
              >
                <CalendarDays size={12} /> Reschedule
              </button>
              <button
                onClick={() => handleAddToQueue(stop)}
                className="flex items-center gap-1 px-2 py-1 text-xs text-accent-fg hover:text-accent-fg bg-accent-soft border border-accent/20 rounded transition-colors"
              >
                <Plus size={12} /> Add to Today
              </button>
              <button
                onClick={() => setExpandedNotes(expandedNotes === stop.id ? null : stop.id)}
                className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-fg bg-page border border-line rounded transition-colors"
              >
                <StickyNote size={12} /> Notes ({stop.notesLog.length})
              </button>
            </div>

            {rescheduleId === stop.id && (
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="bg-page border border-line rounded px-3 py-1.5 text-xs text-fg"
                />
                <button
                  onClick={() => handleReschedule(stop.id)}
                  className="px-3 py-1.5 text-xs bg-accent hover:bg-accent-strong text-accent-on rounded transition-colors"
                >
                  Save
                </button>
              </div>
            )}

            {expandedNotes === stop.id && stop.notesLog.length > 0 && (
              <div className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                {stop.notesLog.map((n) => (
                  <div key={n.id} className="text-xs text-fg-muted bg-page rounded px-2 py-1.5">
                    <span className={n.system ? "text-fg-subtle italic" : "text-fg-2"}>{n.text}</span>
                    <span className="text-fg-subtle ml-2">
                      {new Date(n.timestamp).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {followUpStops.length === 0 && (
        <div className="text-center py-16 text-fg-subtle">
          <Clock size={40} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm">No follow-ups scheduled.</p>
        </div>
      )}
      {renderGroup("Overdue", overdue, true)}
      {renderGroup("Upcoming", upcoming, false)}
    </div>
  );
}
