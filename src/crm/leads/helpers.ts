// Formatting helpers shared by the leads views (currency, dates, relative time).
import { localTodayStr } from "../../lib/date";

// ---------------------------------------------------------------------------
// Shared formatting/date helpers for the Leads surfaces (field + desk).
// Verbatim extraction from the original LeadsTab.tsx monolith.
// ---------------------------------------------------------------------------

export function formatCurrency(val: number): string {
  if (val >= 1000) return `$${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k`;
  return `$${val.toLocaleString()}`;
}

/** Format an ISO date as a short local date. */
export function formatDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Format an ISO timestamp as a short local date and time. */
export function formatDateTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Relative time such as "3d ago". */
export function timeAgo(iso: string): string {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/** True when a YYYY-MM-DD date is before today. */
export function isOverdue(dateStr: string): boolean {
  if (!dateStr) return false;
  const today = localTodayStr();
  return dateStr < today;
}

/** Build a Google Maps navigation URL for the given address string. */
export function mapsNavUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

/** Today's local date as YYYY-MM-DD. */
export function todayISO(): string {
  return localTodayStr();
}
