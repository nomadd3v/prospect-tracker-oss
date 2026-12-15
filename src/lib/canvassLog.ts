// Daily canvass log — accumulates End Day summaries in localStorage (local-only, not synced)

const CANVASS_LOG_KEY = "bb-canvass-log";
const MAX_ENTRIES = 90;

export interface CanvassLogEntry {
  date: string;
  total: number;
  notVis: number;
  noAns: number;
  cbl: number;
  dmu: number;
  notInt: number;
  converted: number;
}

/** Read the persisted end-of-day summaries from local storage. */
export function loadCanvassLog(): CanvassLogEntry[] {
  try {
    const raw = localStorage.getItem(CANVASS_LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Append one day summary to the persisted log and return the updated log. */
export function appendDaySummary(entry: CanvassLogEntry): CanvassLogEntry[] {
  const log = loadCanvassLog();

  // Normalize date to YYYY-MM-DD
  const d =
    typeof entry.date === "string" && entry.date.includes("-")
      ? entry.date
      : new Date(entry.date).toISOString().slice(0, 10);

  const record: CanvassLogEntry = { ...entry, date: d };

  // Dedupe: update existing entry for same date
  const idx = log.findIndex((e) => e.date === d);
  if (idx >= 0) log[idx] = record;
  else log.push(record);

  // Sort by date, trim oldest
  log.sort((a, b) => a.date.localeCompare(b.date));
  while (log.length > MAX_ENTRIES) log.shift();

  localStorage.setItem(CANVASS_LOG_KEY, JSON.stringify(log));
  return log;
}
