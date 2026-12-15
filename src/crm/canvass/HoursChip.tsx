// HoursChip: open/closed badge for a stop. Pure presentational.
// The hoursChip() computation lives in ./hoursChip.ts, split per
// react-refresh/only-export-components.

import { Clock } from "lucide-react";

/** Open/closed chip computed from the stop's business hours. */
export default function HoursChip({
  label,
  isOpen,
}: {
  label: string;
  isOpen: boolean | null;
}) {
  const base = "inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border";
  if (isOpen === null)
    return <span className={`${base} bg-raised text-fg-muted border-line`}><Clock size={10} /> {label}</span>;
  if (isOpen)
    return <span className={`${base} bg-ok-soft text-ok-fg border-ok/30`}><Clock size={10} /> {label} · Open</span>;
  return <span className={`${base} bg-danger-soft text-danger-fg border-danger/30`}><Clock size={10} /> {label} · Closed</span>;
}
