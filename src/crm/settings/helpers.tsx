// Non-component helpers shared by the SettingsTab section components.
// Split out of shared.tsx because
// react-refresh/only-export-components forbids mixing component exports
// with plain function/constant exports in the same file.

import { Loader2, CheckCircle2 } from "lucide-react";

export const DEFAULT_BLOCKLIST = [
  "McDonald's", "Subway", "Starbucks", "Burger King", "Chick-fil-A",
  "Wendy's", "Taco Bell", "Domino's", "Pizza Hut", "KFC", "Dunkin'", "Popeyes",
];

/** Relative time such as "5 min ago". */
export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/** Small coloured badge for a sync status string. */
export function statusBadge(status: string) {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    idle: { bg: "bg-raised", text: "text-fg-muted", label: "Idle" },
    saving: { bg: "bg-warn-soft", text: "text-warn-fg", label: "Saving..." },
    saved: { bg: "bg-ok-soft", text: "text-ok-fg", label: "Saved" },
    syncing: { bg: "bg-warn-soft", text: "text-warn-fg", label: "Syncing..." },
    synced: { bg: "bg-ok-soft", text: "text-ok-fg", label: "Synced" },
    error: { bg: "bg-danger-soft", text: "text-danger-fg", label: "Error" },
    unsupported: { bg: "bg-danger-soft", text: "text-danger-fg", label: "Unsupported" },
    disabled: { bg: "bg-raised", text: "text-fg-muted", label: "Disabled" },
  };
  const s = map[status] ?? map.idle;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium ${s.bg} ${s.text}`}>
      {status === "saving" || status === "syncing" ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : status === "saved" || status === "synced" ? (
        <CheckCircle2 className="w-3 h-3" />
      ) : null}
      {s.label}
    </span>
  );
}
