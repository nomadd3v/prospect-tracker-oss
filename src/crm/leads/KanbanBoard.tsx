// Drag-and-drop Kanban board of leads grouped by pipeline stage.
import { useState, type DragEvent } from "react";
import { GripVertical, Calendar } from "lucide-react";
import type { ProspectLead, Stage } from "../../types/prospect";
import { PriorityBadge } from "./Badges";
import { KANBAN_STAGES } from "./stageConfig";
import { formatCurrency, formatDate, timeAgo, isOverdue } from "./helpers";

// ---------------------------------------------------------------------------
// Kanban board — desk-only pipeline management view. Verbatim extraction
// from LeadsTab.tsx (drag-and-drop stage grooming).
// ---------------------------------------------------------------------------

function KanbanCard({
  lead,
  onOpen,
  onDragStart,
}: {
  lead: ProspectLead;
  onOpen: (id: string) => void;
  onDragStart: (e: DragEvent, id: string) => void;
}) {
  const lastActivity = lead.activities[0];
  const hasOverdue = lead.followUps.some((fu) => !fu.completed && isOverdue(fu.date));

  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, lead.id)}
      onClick={() => onOpen(lead.id)}
      className="bg-page border border-line rounded-lg p-3 cursor-pointer hover:border-accent/40 transition-colors group"
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <h4 className="text-[13px] font-medium text-fg-strong truncate flex-1">{lead.name}</h4>
        <GripVertical className="w-3.5 h-3.5 text-fg-subtle opacity-0 group-hover:opacity-100 transition-opacity shrink-0 cursor-grab" />
      </div>

      {lead.contact && (
        <p className="text-[11px] text-fg-muted mb-1.5 truncate">{lead.contact}</p>
      )}

      <div className="flex items-center gap-1.5 mb-2">
        <PriorityBadge priority={lead.priority} />
        {lead.value > 0 && (
          <span className="text-[10px] text-ok-fg font-medium">{formatCurrency(lead.value)}</span>
        )}
      </div>

      {(lead.followUpDate || lastActivity) && (
        <div className="flex items-center justify-between text-[10px] mt-1.5 pt-1.5 border-t border-line">
          {lead.followUpDate && (
            <span className={`flex items-center gap-1 ${hasOverdue ? "text-danger-fg" : "text-fg-subtle"}`}>
              <Calendar className="w-3 h-3" />
              {formatDate(lead.followUpDate)}
            </span>
          )}
          {lastActivity && (
            <span className="text-fg-subtle ml-auto">{timeAgo(lastActivity.timestamp)}</span>
          )}
        </div>
      )}
    </div>
  );
}

function KanbanColumn({
  stage,
  leads,
  onOpen,
  onDragStart,
  onDrop,
}: {
  stage: typeof KANBAN_STAGES[number];
  leads: ProspectLead[];
  onOpen: (id: string) => void;
  onDragStart: (e: DragEvent, id: string) => void;
  onDrop: (stage: Stage) => void;
}) {
  const [over, setOver] = useState(false);
  const totalValue = leads.reduce((s, l) => s + l.value, 0);

  return (
    <div
      className={`flex flex-col min-w-[240px] w-[240px] shrink-0 rounded-lg transition-colors ${over ? "bg-accent-soft/30" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onDrop(stage.key); }}
    >
      {/* Column header */}
      <div className={`flex items-center justify-between px-3 py-2 mb-2 rounded-lg ${stage.bg} border ${stage.border}`}>
        <div className="flex items-center gap-2">
          <span className={`text-[12px] font-semibold ${stage.color}`}>{stage.label}</span>
          <span className="text-[10px] text-fg-subtle bg-page/60 px-1.5 py-0.5 rounded">{leads.length}</span>
        </div>
        {totalValue > 0 && (
          <span className="text-[10px] text-fg-subtle">{formatCurrency(totalValue)}</span>
        )}
      </div>

      {/* Cards */}
      <div className="flex flex-col gap-2 flex-1 min-h-[120px]">
        {leads.map((lead) => (
          <KanbanCard key={lead.id} lead={lead} onOpen={onOpen} onDragStart={onDragStart} />
        ))}
        {leads.length === 0 && (
          <div className="flex-1 flex items-center justify-center border border-dashed border-line rounded-lg">
            <span className="text-[11px] text-fg-subtle">Drop leads here</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Kanban board; dropping a card on a column changes the lead's stage. */
export function KanbanBoard({
  kanbanGroups,
  onOpen,
  onDragStart,
  onDrop,
}: {
  kanbanGroups: Record<Stage, ProspectLead[]>;
  onOpen: (id: string) => void;
  onDragStart: (e: DragEvent, id: string) => void;
  onDrop: (stage: Stage) => void;
}) {
  return (
    <div className="overflow-x-auto pb-4">
      <div className="flex gap-3 min-w-min">
        {KANBAN_STAGES.map((stage) => (
          <KanbanColumn
            key={stage.key}
            stage={stage}
            leads={kanbanGroups[stage.key]}
            onOpen={onOpen}
            onDragStart={onDragStart}
            onDrop={onDrop}
          />
        ))}
      </div>
    </div>
  );
}
