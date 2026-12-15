// List view of pipeline leads with sorting and inline quick actions.
import type { ProspectLead } from "../../types/prospect";
import type { ReactNode } from "react";
import { StageBadge, PriorityBadge } from "./Badges";
import { formatCurrency, formatDate, timeAgo, isOverdue } from "./helpers";

// ---------------------------------------------------------------------------
// Shared list/card view for the Leads surfaces (mobile-card + desktop-table
// modes). Verbatim extraction from LeadsTab.tsx.
// ---------------------------------------------------------------------------

export function ListView({
  leads,
  onOpen,
  sortKey,
  sortDir,
  onSort,
  isMobile,
  badgeFor,
}: {
  leads: ProspectLead[];
  onOpen: (id: string) => void;
  sortKey: string;
  sortDir: "asc" | "desc";
  onSort: (key: string) => void;
  isMobile: boolean;
  /** Optional per-lead badge after the name (business split). */
  badgeFor?: (lead: ProspectLead) => ReactNode;
}) {
  const columns: { key: string; label: string; width: string }[] = [
    { key: "name", label: "Name", width: "flex-[2]" },
    { key: "contact", label: "Contact", width: "flex-[1.5]" },
    { key: "stage", label: "Stage", width: "flex-1" },
    { key: "priority", label: "Priority", width: "flex-1" },
    { key: "value", label: "Value", width: "flex-1" },
    { key: "city", label: "City", width: "flex-1" },
    { key: "followUpDate", label: "Follow-up", width: "flex-1" },
    { key: "lastContact", label: "Last Contact", width: "flex-1" },
  ];

  const sortIndicator = (key: string) => {
    if (sortKey !== key) return null;
    return <span className="ml-1 text-accent-fg">{sortDir === "asc" ? "↑" : "↓"}</span>;
  };

  if (isMobile) {
    return (
      <div className="space-y-2">
        {leads.length === 0 && (
          <div className="px-4 py-12 text-center text-[13px] text-fg-subtle">No leads match your filters</div>
        )}
        {leads.map((lead) => (
          <div
            key={lead.id}
            onClick={() => onOpen(lead.id)}
            className="bg-surface border border-line rounded-lg p-3 active:bg-accent-soft/30 cursor-pointer transition-colors"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-fg-strong font-medium truncate">{lead.name}{badgeFor && <span className="ml-1.5 align-middle">{badgeFor(lead)}</span>}</p>
                <p className="text-[11px] text-fg-muted truncate">{lead.contact}{lead.phone ? ` · ${lead.phone}` : ""}</p>
              </div>
              <StageBadge stage={lead.stage} />
            </div>
            <div className="flex items-center gap-3 mt-2">
              <PriorityBadge priority={lead.priority} />
              {lead.value > 0 && (
                <span className="text-[12px] text-ok-fg font-medium">{formatCurrency(lead.value)}</span>
              )}
              {lead.city && <span className="text-[11px] text-fg-subtle">{lead.city}</span>}
              {lead.followUpDate && (
                <span className={`text-[11px] ml-auto ${isOverdue(lead.followUpDate) ? "text-danger-fg" : "text-fg-subtle"}`}>
                  {formatDate(lead.followUpDate)}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="bg-surface border border-line rounded-lg overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line bg-page/50">
        {columns.map((col) => (
          <button
            key={col.key}
            onClick={() => onSort(col.key)}
            className={`${col.width} text-left text-[10px] text-fg-subtle uppercase tracking-wider font-medium hover:text-fg-2 transition-colors`}
          >
            {col.label}{sortIndicator(col.key)}
          </button>
        ))}
      </div>

      {/* Rows */}
      {leads.length === 0 && (
        <div className="px-4 py-12 text-center text-[13px] text-fg-subtle">No leads match your filters</div>
      )}
      {leads.map((lead) => (
        <div
          key={lead.id}
          onClick={() => onOpen(lead.id)}
          className="flex items-center gap-2 px-4 py-3 border-b border-line hover:bg-accent-soft/30 cursor-pointer transition-colors"
        >
          <div className="flex-[2] min-w-0">
            <p className="text-[13px] text-fg-strong truncate">{lead.name}{badgeFor && <span className="ml-1.5 align-middle">{badgeFor(lead)}</span>}</p>
            <p className="text-[10px] text-fg-subtle truncate">{lead.type}</p>
          </div>
          <div className="flex-[1.5] min-w-0">
            <p className="text-[12px] text-fg-2 truncate">{lead.contact}</p>
            <p className="text-[10px] text-fg-subtle truncate">{lead.phone}</p>
          </div>
          <div className="flex-1"><StageBadge stage={lead.stage} /></div>
          <div className="flex-1"><PriorityBadge priority={lead.priority} /></div>
          <div className="flex-1 text-[12px] text-ok-fg font-medium">
            {lead.value > 0 ? formatCurrency(lead.value) : "-"}
          </div>
          <div className="flex-1 text-[12px] text-fg-muted truncate">{lead.city}</div>
          <div className={`flex-1 text-[11px] ${lead.followUpDate && isOverdue(lead.followUpDate) ? "text-danger-fg" : "text-fg-subtle"}`}>
            {lead.followUpDate ? formatDate(lead.followUpDate) : "-"}
          </div>
          <div className="flex-1 text-[11px] text-fg-subtle">
            {lead.lastContact ? timeAgo(lead.lastContact) : "-"}
          </div>
        </div>
      ))}
    </div>
  );
}
