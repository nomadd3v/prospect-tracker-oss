// "Completed" panel, used by CanvassTab. Self-contained: owns its own data
// via useProspects/useToast.

import { useState, useMemo } from "react";
import { Filter, CheckCircle2 } from "lucide-react";
import CanvassCard from "../CanvassCard";
import ConvertModal from "../ConvertModal";
import { useProspects } from "../../store/ProspectStore";
import { useToast } from "../../components/ui/Toast";
import type { CanvassStop, CanvassStatus } from "../../types/prospect";
import {
  CANVASS_COMPLETED_STATUSES,
  CANVASS_STATUS_LABELS,
} from "../../types/prospect";
import { TODAY } from "./shared";

/** List of stops already worked today. */
export default function CompletedPanel() {
  const { canvassStops, dispatch } = useProspects();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<CanvassStatus | "all">("all");
  const [convertStop, setConvertStop] = useState<CanvassStop | null>(null);

  const completedStops = useMemo(
    () =>
      canvassStops
        .filter((s) => CANVASS_COMPLETED_STATUSES.includes(s.status))
        .filter((s) => statusFilter === "all" || s.status === statusFilter)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [canvassStops, statusFilter]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [completedStops]);

  function handleConvert(stop: CanvassStop, data: Record<string, unknown>) {
    dispatch({
      type: "CONVERT_STOP_TO_LEAD",
      stopId: stop.id,
      lead: data as never,
    });
    setConvertStop(null);
    toast("success", `${stop.name} converted to lead`);
  }

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <div className="flex items-center gap-2">
        <Filter size={14} className="text-fg-subtle" />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CanvassStatus | "all")}
          className="bg-page border border-line rounded px-3 py-1.5 text-xs text-fg-2"
        >
          <option value="all">All Completed ({canvassStops.filter((s) => CANVASS_COMPLETED_STATUSES.includes(s.status)).length})</option>
          {CANVASS_COMPLETED_STATUSES.map((s) => {
            const count = canvassStops.filter((st) => st.status === s).length;
            return (
              <option key={s} value={s}>
                {CANVASS_STATUS_LABELS[s]} ({count})
              </option>
            );
          })}
        </select>
      </div>

      {completedStops.length === 0 && (
        <div className="text-center py-16 text-fg-subtle">
          <CheckCircle2 size={40} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm">No completed stops{statusFilter !== "all" ? " for this filter" : ""}.</p>
        </div>
      )}

      <div className="space-y-2">
        {completedStops.map((stop) => {
          const daysDiff = stop.updatedAt
            ? Math.floor((now - new Date(stop.updatedAt).getTime()) / 86_400_000)
            : null;
          const ageLabel =
            daysDiff === 0 ? "today"
            : daysDiff === 1 ? "yesterday"
            : daysDiff != null && daysDiff > 1 ? `${daysDiff}d ago`
            : undefined;
          const overdue = stop.followUpDate ? stop.followUpDate < TODAY : false;
          return (
            <CanvassCard
              key={stop.id}
              stop={stop}
              ageLabel={ageLabel}
              overdue={overdue}
              onConvert={(s) => setConvertStop(s)}
            />
          );
        })}
      </div>

      {convertStop && (
        <ConvertModal
          stop={convertStop}
          onClose={() => setConvertStop(null)}
          onConvert={(data) => handleConvert(convertStop, data)}
        />
      )}
    </div>
  );
}
