import type { DbPriority } from "../types/prospect";
import { PRIORITY_CONFIG } from "./dbShared";

export function PriorityBadge({ priority }: { priority: DbPriority }) {
  const cfg = PRIORITY_CONFIG[priority];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${cfg.bg} ${cfg.color}`}>
      {cfg.icon && <span>{cfg.icon}</span>}
      {cfg.label}
    </span>
  );
}
