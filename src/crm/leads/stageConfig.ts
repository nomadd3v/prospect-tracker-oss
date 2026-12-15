// Pipeline stage, priority and source configuration (labels and colours) for the leads views.
import type { Priority, ActivityType, Stage } from "../../types/prospect";
import {
  Phone,
  Mail,
  StickyNote,
  PhoneCall,
  Video,
  MapPinned,
  ClipboardCheck,
  ArrowRightLeft,
  Calendar,
  MessageSquare,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Shared stage/priority/activity configuration for the Leads surfaces.
// Verbatim extraction from the original LeadsTab.tsx monolith.
// ---------------------------------------------------------------------------

export const KANBAN_STAGES: { key: Stage; label: string; color: string; bg: string; border: string }[] = [
  { key: "new", label: "New", color: "text-accent-fg", bg: "bg-accent-soft", border: "border-accent/30" },
  { key: "visited", label: "Visited", color: "text-alt-fg", bg: "bg-alt-soft", border: "border-alt/30" },
  { key: "fixes", label: "Fixes Given", color: "text-warn-fg", bg: "bg-warn-soft", border: "border-warn/30" },
  { key: "interested", label: "Interested", color: "text-hot-fg", bg: "bg-hot-soft", border: "border-hot/30" },
  { key: "quoted", label: "Quoted", color: "text-hot-fg", bg: "bg-hot-soft", border: "border-hot/30" },
  { key: "won", label: "Won", color: "text-ok-fg", bg: "bg-ok-soft", border: "border-ok/30" },
];

export const ALL_STAGES: { key: Stage; label: string; color: string; bg: string }[] = [
  { key: "new", label: "New", color: "text-accent-fg", bg: "bg-accent" },
  { key: "visited", label: "Visited", color: "text-alt-fg", bg: "bg-alt" },
  { key: "fixes", label: "Fixes Given", color: "text-warn-fg", bg: "bg-warn" },
  { key: "interested", label: "Interested", color: "text-hot-fg", bg: "bg-hot" },
  { key: "quoted", label: "Quoted", color: "text-hot-fg", bg: "bg-hot" },
  { key: "won", label: "Won", color: "text-ok-fg", bg: "bg-ok" },
  { key: "lost", label: "Lost", color: "text-danger-fg", bg: "bg-danger" },
];

export const PRIORITY_CONFIG: Record<Priority, { label: string; text: string; bg: string; dot: string }> = {
  hot: { label: "Hot", text: "text-danger-fg", bg: "bg-danger-soft", dot: "bg-danger" },
  warm: { label: "Warm", text: "text-warn-fg", bg: "bg-warn-soft", dot: "bg-warn" },
  cold: { label: "Cold", text: "text-accent-fg", bg: "bg-accent-soft", dot: "bg-accent" },
};

export const SOURCES = ["Walk-in", "Referral", "Website", "Cold Call", "Canvass", "Trade Show", "Social Media", "Other"];

export const ACTIVITY_ICONS: Record<ActivityType, typeof Phone> = {
  call: PhoneCall,
  sms: MessageSquare,
  email: Mail,
  note: StickyNote,
  stage_change: ArrowRightLeft,
  meeting: Video,
  site_visit: MapPinned,
  follow_up: Calendar,
  task: ClipboardCheck,
};

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  call: "Call", sms: "Text / SMS", email: "Email", note: "Note", stage_change: "Stage Change",
  meeting: "Meeting", site_visit: "Site Visit", follow_up: "Follow-up", task: "Task",
};

export const ACTIVITY_TYPES: ActivityType[] = ["call", "sms", "email", "note", "meeting", "site_visit", "follow_up", "task"];
