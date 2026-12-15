/**
 * CSV export utilities for CRM data.
 */

import type { ProspectLead, CanvassStop, DbRecord, DayLog } from "../types/prospect";
import { exportFile, type ExportResult } from "./exportFile";
import { localTodayStr } from "./date";

/**
 * Quote a CSV cell. Cells that a spreadsheet would read as a formula (leading = @ tab CR, or a
 * leading + / - that is not a plain number or phone) get a single-quote prefix, so scraped
 * business names cannot execute when the export is opened in Excel or Sheets.
 */
function escapeCsv(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s))) s = `'${s}`;
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function downloadCsv(filename: string, content: string): Promise<ExportResult> {
  return exportFile(filename, content, "text/csv;charset=utf-8;");
}

/** Export the leads pipeline as CSV. */
export function exportLeadsCsv(leads: ProspectLead[]): Promise<ExportResult> {
  const headers = [
    "Name", "Contact", "Owner", "Phone", "Email", "Address", "City", "State", "Zip",
    "Type", "Value", "Monthly Recurring", "Source", "Priority", "Stage",
    "Website", "Follow-Up Date", "Last Contact", "Referred By",
    "Tags", "Notes", "Created",
  ];
  const rows = leads.map((l) => [
    l.name, l.contact, l.owner, l.phone, l.email, l.address, l.city, l.state, l.zip,
    l.type, l.value, l.monthlyRecurring, l.source, l.priority, l.stage,
    l.website, l.followUpDate, l.lastContact, l.referredBy,
    l.tags.join("; "), l.notes, l.createdAt,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  return downloadCsv(`leads-export-${localTodayStr()}.csv`, csv);
}

/** Export database records as CSV. */
export function exportDbRecordsCsv(records: DbRecord[]): Promise<ExportResult> {
  const headers = [
    "Name", "Address", "City", "Zip", "Area", "Phone", "Email", "Website",
    "Type", "Rating", "Reviews", "Score", "Priority", "Status",
    "Contact Name", "Contact Title", "Day Assigned", "Menu Link",
    "Notes", "Tags",
  ];
  const rows = records.map((r) => [
    r.businessName, r.address, r.city, r.zip, r.area,
    r.verifiedPhone || r.scrapedPhone, r.verifiedEmail || r.scrapedEmail, r.website,
    r.type, r.rating, r.reviews, r.score, r.priority, r.status,
    r.verifiedContactName || r.scrapedContactName,
    r.verifiedContactTitle || r.scrapedContactTitle,
    r.dayAssigned, r.menuLink,
    r.notes, r.tags.join("; "),
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  return downloadCsv(`db-records-export-${localTodayStr()}.csv`, csv);
}

/** Export canvass stops as CSV. */
export function exportCanvassCsv(stops: CanvassStop[]): Promise<ExportResult> {
  const headers = [
    "Name", "Address", "City", "State", "Zip", "Phone", "Email",
    "Status", "Date", "Follow-Up Date", "Notes",
  ];
  const rows = stops.map((s) => [
    s.name, s.address, s.city, s.state, s.zip, s.phone, s.email,
    s.status, s.date, s.followUpDate, s.notes,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  return downloadCsv(`canvass-export-${localTodayStr()}.csv`, csv);
}

/** Export end-of-day logs as CSV. */
export function exportDayLogsCsv(logs: DayLog[]): Promise<ExportResult> {
  const headers = [
    "Date", "Stops Visited", "Conversions", "No Answers",
    "Not Interested", "Come Back", "Notes",
  ];
  const rows = logs.map((l) => [
    l.date, l.stopsVisited, l.conversions, l.noAnswers,
    l.notInterested, l.comeBack, l.notes,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  return downloadCsv(`canvass-log-${localTodayStr()}.csv`, csv);
}

/** Export every collection as one JSON backup file. */
export function exportFullBackup(data: {
  leads: ProspectLead[];
  canvassStops: CanvassStop[];
  dbRecords: DbRecord[];
  dayLogs: DayLog[];
  blocklist: string[];
}): Promise<ExportResult> {
  const payload = {
    version: "1.0",
    exportedAt: new Date().toISOString(),
    app: "BuildBridge Prospects",
    ...data,
  };
  return exportFile(
    `prospect-tracker-backup-${localTodayStr()}.json`,
    JSON.stringify(payload, null, 2),
    "application/json",
  );
}
