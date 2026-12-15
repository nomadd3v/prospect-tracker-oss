// Small badges for lead stage and priority.
import type { Stage, Priority } from "../../types/prospect";
import { ALL_STAGES, PRIORITY_CONFIG } from "./stageConfig";

// ---------------------------------------------------------------------------
// Shared badges for the Leads surfaces. Verbatim extraction from LeadsTab.tsx.
// ---------------------------------------------------------------------------

export function StageBadge({ stage }: { stage: Stage }) {
  const s = ALL_STAGES.find((x) => x.key === stage);
  if (!s) return null;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium ${s.color} ${s.bg}/10`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.bg}`} />
      {s.label}
    </span>
  );
}

/** Coloured badge for a lead priority. */
export function PriorityBadge({ priority }: { priority: Priority }) {
  const p = PRIORITY_CONFIG[priority];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium ${p.text} ${p.bg}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${p.dot}`} />
      {p.label}
    </span>
  );
}
