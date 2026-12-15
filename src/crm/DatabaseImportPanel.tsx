import { useState, useMemo, useCallback, useRef } from "react";
import { Upload, Download, FileJson } from "lucide-react";
import { useGeocoder } from "../hooks/useGeocoder";
import CuratedImportButton from "./CuratedImportButton";
import RerankButton from "./RerankButton";
import MetadataBackfillButton from "./MetadataBackfillButton";
import type { DbRecord, DbPriority, DbStatus } from "../types/prospect";
import { DB_PRIORITY_ORDER, DB_STATUS_LABELS } from "../types/prospect";

// ---------------------------------------------------------------------------
import { PRIORITY_CONFIG, STATUS_COLORS, todayISO, scoreColor, parseCSV } from "./dbShared";
import { GeocodingPanel } from "./DatabaseGeocodingPanel";
import { PriorityBadge } from "./DatabasePriorityBadge";
import type { PanelProps } from "./dbShared";

export function ImportPanel({ records, dispatch, toast }: PanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importData, setImportData] = useState<DbRecord[] | null>(null);
  const [importFields, setImportFields] = useState<string[]>([]);
  const [importError, setImportError] = useState("");
  const [importFileType, setImportFileType] = useState<"json" | "csv" | null>(null);
  const geocoder = useGeocoder(dispatch);

  // --- filters for CSV export (reuse browse filters concept) ---
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<Set<DbPriority>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<DbStatus>>(new Set());

  const exportFiltered = useMemo(() => {
    const q = search.toLowerCase();
    return records.filter((r) => {
      if (q && !r.businessName.toLowerCase().includes(q) && !r.city.toLowerCase().includes(q)) return false;
      if (priorityFilter.size > 0 && !priorityFilter.has(r.priority)) return false;
      if (statusFilter.size > 0 && !statusFilter.has(r.status)) return false;
      return true;
    });
  }, [records, search, priorityFilter, statusFilter]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRawToDbRecords = useCallback((arr: Record<string, any>[]): DbRecord[] => {
    const now = new Date().toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return arr.map((item: any, idx: number) => ({
      id: item.id || `import-${Date.now()}-${idx}`,
      businessName: item.businessName || item.business_name || item.name || item.title || "Unknown",
      address: item.address || item.street || "",
      city: item.city || "",
      zip: item.zip || item.zipcode || item.postal_code || "",
      area: item.area || item.region || item.neighborhood || "",
      scrapedPhone: item.scrapedPhone || item.scraped_phone || item.phone || item.telephone || "",
      verifiedPhone: item.verifiedPhone || item.verified_phone || "",
      scrapedEmail: item.scrapedEmail || item.scraped_email || item.email || "",
      verifiedEmail: item.verifiedEmail || item.verified_email || "",
      website: item.website || item.url || "",
      type: item.type || item.category || item.cuisine || "",
      rating: Number(item.rating) || 0,
      reviews: Number(item.reviews) || Number(item.review_count) || 0,
      score: Number(item.score) || 70,
      priority: (item.priority as DbPriority) || "warm",
      status: (item.status as DbStatus) || "unworked",
      dayAssigned: item.dayAssigned || "",
      scrapedContactName: item.scrapedContactName || item.scraped_contact_name || item.contactName || item.contact_name || item.contact || "",
      verifiedContactName: item.verifiedContactName || item.verified_contact_name || "",
      scrapedContactTitle: item.scrapedContactTitle || item.scraped_contact_title || item.contactTitle || item.contact_title || "",
      verifiedContactTitle: item.verifiedContactTitle || item.verified_contact_title || "",
      notes: item.notes || "",
      menuLink: item.menuLink || item.menu_link || item.menu_url || "",
      cooldownDate: item.cooldownDate || "",
      droppedCount: Number(item.droppedCount) || 0,
      tags: Array.isArray(item.tags) ? item.tags : item.tags ? [item.tags] : [],
      lat: Number(item.lat) || Number(item.latitude) || 0,
      lng: Number(item.lng) || Number(item.longitude) || Number(item.lon) || 0,
      currentPOS: item.currentPOS || item.current_pos || "",
      contractExpiresDate: item.contractExpiresDate || item.contract_expires_date || "",
      referralSource: item.referralSource || item.referral_source || "",
      createdAt: item.createdAt || now,
      updatedAt: now,
    }));
  }, []);

  const processFile = useCallback((file: File) => {
    setImportError("");
    setImportData(null);
    setImportFields([]);
    setImportFileType(null);

    const isCSV = file.name.toLowerCase().endsWith(".csv");
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;

        if (isCSV) {
          const rows = parseCSV(text);
          if (rows.length === 0) {
            setImportError("No data rows found in CSV file");
            return;
          }
          const fields = Object.keys(rows[0]);
          setImportFields(fields);
          setImportFileType("csv");
          const mapped = mapRawToDbRecords(rows);
          setImportData(mapped);
        } else {
          const raw = JSON.parse(text);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const arr: any[] = Array.isArray(raw) ? raw : (raw as any).records ?? (raw as any).data ?? [];
          if (!Array.isArray(arr) || arr.length === 0) {
            setImportError("No records found in JSON file");
            return;
          }
          const fields = Object.keys(arr[0]);
          setImportFields(fields);
          setImportFileType("json");
          const mapped = mapRawToDbRecords(arr);
          setImportData(mapped);
        }
      } catch {
        setImportError(isCSV ? "Failed to parse CSV file. Check format and encoding." : "Failed to parse JSON file. Ensure valid JSON array.");
      }
    };
    reader.readAsText(file);
  }, [mapRawToDbRecords]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  }, [processFile]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const doImport = () => {
    if (!importData) return;
    const missingCoords = importData.filter((r) => !r.lat && !r.lng && (r.address || r.city)).length;
    dispatch({ type: "ADD_DB_RECORDS", records: importData });
    if (missingCoords > 0) {
      toast("info", `Imported ${importData.length} records — ${missingCoords} need geocoding`);
    } else {
      toast("success", `Imported ${importData.length} records (all geocoded)`);
    }
    setImportData(null);
    setImportFields([]);
    setImportFileType(null);
  };

  const exportCSV = () => {
    if (exportFiltered.length === 0) { toast("warning", "No records to export"); return; }

    const headers = [
      "businessName","address","city","zip","area",
      "scrapedPhone","verifiedPhone","scrapedEmail","verifiedEmail",
      "website","type","rating","reviews","score","priority","status","dayAssigned",
      "scrapedContactName","verifiedContactName","scrapedContactTitle","verifiedContactTitle",
      "notes","menuLink","tags",
    ];
    const rows = exportFiltered.map((r) =>
      headers.map((h) => {
        const val = (r as unknown as Record<string, unknown>)[h];
        if (Array.isArray(val)) return `"${val.join(";")}"`;
        if (typeof val === "string" && (val.includes(",") || val.includes('"') || val.includes("\n")))
          return `"${val.replace(/"/g, '""')}"`;
        return val ?? "";
      }).join(","),
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `db-records-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast("success", `Exported ${exportFiltered.length} records as CSV`);
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-6">
      {/* Curated enrichment import — safe INSERT-only path */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-2 flex items-center gap-2">
          <FileJson size={16} className="text-ok-fg" /> Curated leads (enriched)
        </h3>
        <p className="text-xs text-fg-subtle mb-3">
          Import a curated JSON lead export. Dedupes by name (never overwrites your
          edits) and keeps the review/tenure/license signals. This is the recommended import.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CuratedImportButton />
          <RerankButton />
          <MetadataBackfillButton />
        </div>
      </div>

      {/* Generic import section (legacy JSON/CSV mapping) */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
          <FileJson size={16} className="text-accent-fg" /> Import Records (JSON / CSV)
        </h3>

        {/* Drop zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
            dragOver
              ? "border-accent bg-accent-soft"
              : "border-line hover:border-line-strong bg-surface"
          }`}
        >
          <Upload size={32} className="mx-auto mb-2 text-fg-subtle" />
          <p className="text-sm text-fg-2">Drop a JSON or CSV file here or click to browse</p>
          <p className="text-xs text-fg-subtle mt-1">Accepts JSON arrays or CSV files with header row</p>
          <input ref={fileRef} type="file" accept=".json,.csv" onChange={handleFileChange} className="hidden" />
        </div>

        {importError && (
          <p className="mt-2 text-xs text-danger-fg">{importError}</p>
        )}

        {/* Preview */}
        {importData && (
          <div className="mt-4 bg-surface border border-line rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-fg-strong">
                {importData.length} records ready to import
                {importFileType && (
                  <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-medium bg-accent-soft text-accent-fg uppercase">
                    {importFileType}
                  </span>
                )}
              </span>
              <button onClick={() => { setImportData(null); setImportFields([]); setImportFileType(null); }} className="text-xs text-fg-subtle hover:text-fg-2">
                Clear
              </button>
            </div>

            {/* Field mapping */}
            <div>
              <span className="text-[10px] text-fg-subtle uppercase tracking-wider">Fields detected</span>
              <div className="flex flex-wrap gap-1 mt-1">
                {importFields.map((f) => (
                  <span key={f} className="px-2 py-0.5 rounded bg-page text-[11px] text-fg-muted border border-line">
                    {f}
                  </span>
                ))}
              </div>
            </div>

            {/* Preview table of first 5 records */}
            <div>
              <span className="text-[10px] text-fg-subtle uppercase tracking-wider">Preview (first {Math.min(5, importData.length)})</span>
              <div className="mt-1 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line">
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Name</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">City</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Area</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Type</th>
                      <th className="text-left py-1.5 px-2 text-fg-subtle font-medium">Priority</th>
                      <th className="text-right py-1.5 px-2 text-fg-subtle font-medium">Score</th>
                      <th className="text-right py-1.5 px-2 text-fg-subtle font-medium">Rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importData.slice(0, 5).map((r) => (
                      <tr key={r.id} className="border-b border-line/50 hover:bg-page">
                        <td className="py-1.5 px-2 text-fg font-medium truncate max-w-[200px]">{r.businessName}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.city || "-"}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.area || "-"}</td>
                        <td className="py-1.5 px-2 text-fg-muted">{r.type || "-"}</td>
                        <td className="py-1.5 px-2"><PriorityBadge priority={r.priority} /></td>
                        <td className="py-1.5 px-2 text-right">
                          <span className={`font-bold ${scoreColor(r.score)}`}>{r.score}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-fg-muted">{r.rating.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <button
              onClick={doImport}
              className="w-full py-2 rounded-lg bg-accent text-sm text-accent-on font-medium hover:bg-accent-strong transition-colors"
            >
              Import {importData.length} Records
            </button>
          </div>
        )}
      </div>

      {/* Geocoding section */}
      <GeocodingPanel records={records} geocoder={geocoder} toast={toast} />

      {/* Export section */}
      <div>
        <h3 className="text-sm font-semibold text-fg-strong mb-3 flex items-center gap-2">
          <Download size={16} className="text-ok-fg" /> Export Records (CSV)
        </h3>

        <div className="bg-surface border border-line rounded-lg p-4 space-y-3">
          {/* Quick filter for export */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Filter by name or city..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="px-2.5 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50 w-48"
            />
            {DB_PRIORITY_ORDER.map((p) => (
              <button
                key={p}
                onClick={() => setPriorityFilter((prev) => { const s = new Set(prev); if (s.has(p)) s.delete(p); else s.add(p); return s; })}
                className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                  priorityFilter.has(p)
                    ? `${PRIORITY_CONFIG[p].bg} ${PRIORITY_CONFIG[p].color}`
                    : "bg-page text-fg-subtle hover:text-fg-2"
                }`}
              >
                {PRIORITY_CONFIG[p].label}
              </button>
            ))}
            {(Object.keys(DB_STATUS_LABELS) as DbStatus[]).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter((prev) => { const s = new Set(prev); if (s.has(st)) s.delete(st); else s.add(st); return s; })}
                className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                  statusFilter.has(st)
                    ? `${STATUS_COLORS[st]}`
                    : "bg-page text-fg-subtle hover:text-fg-2"
                }`}
              >
                {DB_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-fg-muted">{exportFiltered.length} records will be exported</span>
            <button
              onClick={exportCSV}
              className="px-4 py-2 rounded-lg bg-ok text-sm text-ok-on font-medium hover:bg-ok-strong transition-colors flex items-center gap-1.5"
            >
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
