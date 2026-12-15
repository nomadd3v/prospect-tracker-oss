/**
 * Rep feature registry. The core sales workflow (log leads, notes, calls,
 * follow-ups, end day) is always visible. Everything listed here is an
 * "extra": the owner always sees it (unless previewing the rep view); a rep
 * sees it only when its key is in app_config.rep_features.
 *
 * the owner 2026-11-03: "I'd rather keep seeing everything so I can keep
 * developing what's there for myself and then I can switch things on for
 * them as they're ready to roll out for production".
 */

export interface FeatureDef {
  key: string;
  label: string;
  description: string;
}

/** The optional features a rep can be granted. */
export const FEATURES = [
  { key: "plaud", label: "Plaud Inbox", description: "Plaud recording drafts inbox and its badge on Canvass." },
  { key: "process_transcript", label: "Process Transcript", description: "Paste or upload a transcript and extract stops and notes." },
  { key: "pull_records", label: "Pull records", description: "Pull database records into the phone working set." },
  { key: "build_run", label: "Build Run", description: "Canvass > More > Build Run." },
  { key: "maps_route", label: "Maps Route", description: "Open today's stops as a Google Maps route from Canvass." },
  { key: "fill_near_me", label: "Fill Near Me", description: "Auto-fill the queue with records near the rep." },
  { key: "clear_queue", label: "Clear Queue", description: "Bulk-clear the day's queue." },
  { key: "mark_inactive", label: "Mark Inactive", description: "Mark a stop's database record inactive for everyone." },
  { key: "ai_notes", label: "AI context notes", description: "AI-generated context notes on a stop card." },
  { key: "stop_history", label: "Stop history", description: "History toggle on a stop card." },
  { key: "tracking_debug", label: "Tracking debug", description: "Points, All Time and last-position readouts on Today mileage." },
  { key: "reschedule_all", label: "Reschedule all to today", description: "Bulk reschedule on the Today tab." },
  { key: "route_tools", label: "Route tools", description: "Route tab Copy, Export, Optimize, RouteXL, start/end picker and mark-inactive." },
  { key: "pipeline_cards", label: "Pipeline value cards", description: "Pipeline Value and Won Revenue stat cards on Leads." },
  { key: "deal_info_tags", label: "Deal info and tags", description: "Deal Info and Tags sections in the lead drawer." },
  { key: "custom_demo_demote", label: "Demote", description: "Demote to Canvass action in the lead drawer." },
  { key: "ai_chat", label: "AI chat button", description: "Header logo button that opens the AI chat." },
] as const satisfies readonly FeatureDef[];

export type FeatureKey = (typeof FEATURES)[number]["key"];

/** Just the keys of FEATURES. */
export const FEATURE_KEYS: readonly string[] = FEATURES.map((f) => f.key);

/** Pure resolution rule, shared by the hook and the tests. */
export function isFeatureEnabled(opts: {
  key: string;
  isOwner: boolean;
  preview: boolean;
  repFeatures: readonly string[];
}): boolean {
  if (opts.isOwner && !opts.preview) return true;
  return opts.repFeatures.includes(opts.key);
}
