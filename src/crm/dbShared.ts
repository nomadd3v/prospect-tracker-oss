import { localTodayStr } from "../lib/date";
import type { DbRecord, DbPriority, DbStatus } from "../types/prospect";

// ---------------------------------------------------------------------------

export const LOCAL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

export const PRIORITY_CONFIG: Record<DbPriority, { label: string; color: string; bg: string; icon?: string }> = {
  fire:  { label: "Fire", color: "text-danger-fg",    bg: "bg-danger-soft",    icon: "🔥" },
  hot:   { label: "Hot",  color: "text-hot-fg", bg: "bg-hot-soft" },
  warm:  { label: "Warm", color: "text-warn-fg", bg: "bg-warn-soft" },
  cold:  { label: "Cold", color: "text-accent-fg",   bg: "bg-accent-soft"  },
  dead:  { label: "Dead", color: "text-fg-subtle",  bg: "bg-raised" },
};

export const STATUS_COLORS: Record<DbStatus, string> = {
  unworked:  "bg-raised text-fg-muted",
  in_canvass: "bg-alt-soft text-alt-fg",
  canvassed: "bg-info-soft text-info-fg",
  converted: "bg-ok-soft text-ok-fg",
  lead:      "bg-accent-soft text-accent-fg",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function todayISO() {
  return localTodayStr();
}

export function isOnCooldown(rec: DbRecord): boolean {
  if (!rec.cooldownDate) return false;
  return rec.cooldownDate > todayISO();
}

export function scoreColor(score: number): string {
  if (score >= 85) return "text-ok-fg";
  if (score >= 65) return "text-warn-fg";
  if (score >= 45) return "text-hot-fg";
  return "text-danger-fg";
}


// ---------------------------------------------------------------------------
// CSV Parser Helper
// ---------------------------------------------------------------------------

export function parseCSV(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  // Parse header
  const headers = parseCSVLine(lines[0]);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h.trim()] = (values[idx] || "").trim();
    });
    rows.push(row);
  }
  return rows;
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

export type ToastFn = (type: "success" | "error" | "warning" | "info", message: string) => void;

export interface PanelProps {
  records: DbRecord[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dispatch: React.Dispatch<any>;
  toast: ToastFn;
  mode: "advanced" | "simple";
}
