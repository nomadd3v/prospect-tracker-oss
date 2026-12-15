// Summary stat cards (counts, pipeline value, follow-ups due) above the leads views.
import { Users, DollarSign, Trophy, AlertTriangle } from "lucide-react";
import type { ProspectLead, AccountFollowUp } from "../../types/prospect";
import { formatCurrency, isOverdue } from "./helpers";
import { useFeature } from "../../hooks/useFeature";

// ---------------------------------------------------------------------------
// Shared stat cards for the Leads surfaces. Verbatim extraction from
// LeadsTab.tsx.
// ---------------------------------------------------------------------------

export function StatCards({ leads, followUps }: { leads: ProspectLead[]; followUps: AccountFollowUp[] }) {
  const showMoney = useFeature("pipeline_cards");
  const activeLeads = leads.filter((l) => l.stage !== "won" && l.stage !== "lost");
  const totalActive = activeLeads.length;
  const pipelineValue = activeLeads.reduce((sum, l) => sum + l.value, 0);
  const wonRevenue = leads.filter((l) => l.stage === "won").reduce((sum, l) => sum + l.value, 0);
  const overdueCount = followUps.filter((fu) => !fu.completed && isOverdue(fu.date)).length;

  const cards = [
    { icon: Users, label: "Active Leads", value: totalActive, color: "text-accent-fg", borderColor: "border-accent/20" },
    ...(showMoney ? [
      { icon: DollarSign, label: "Pipeline Value", value: formatCurrency(pipelineValue), color: "text-ok-fg", borderColor: "border-ok/20" },
      { icon: Trophy, label: "Won Revenue", value: formatCurrency(wonRevenue), color: "text-ok-fg", borderColor: "border-ok/20" },
    ] : []),
    { icon: AlertTriangle, label: "Overdue Follow-ups", value: overdueCount, color: overdueCount > 0 ? "text-danger-fg" : "text-fg-subtle", borderColor: overdueCount > 0 ? "border-danger/20" : "border-line" },
  ];

  return (
    <div className={`grid grid-cols-2 ${cards.length > 2 ? "lg:grid-cols-4" : ""} gap-3`}>
      {cards.map((c) => (
        <div key={c.label} className={`bg-surface border ${c.borderColor} rounded-lg p-4`}>
          <div className="flex items-center gap-2 mb-2">
            <c.icon className={`w-4 h-4 ${c.color}`} />
            <span className="text-[10px] text-fg-subtle uppercase tracking-wider font-medium">{c.label}</span>
          </div>
          <p className={`text-[22px] font-semibold ${c.color}`}>{c.value}</p>
        </div>
      ))}
    </div>
  );
}
