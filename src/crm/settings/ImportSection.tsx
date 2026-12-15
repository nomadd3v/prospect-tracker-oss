// "Import" settings section (JSON backup + Leads CSV) — part of SettingsTab. Presentational only: import
// state/handlers are owned by SettingsTab (they mutate leads/canvass/etc via
// dispatch, snapshot-first).

import type { DragEvent, ChangeEvent, RefObject } from "react";
import { Upload, FileSpreadsheet } from "lucide-react";
import { Section } from "./shared";

export interface ImportPreview {
  fileName: string;
  counts: { leads: number; canvassStops: number; dbRecords: number; dayLogs: number; blocklist: number };
  data: Record<string, unknown>;
}

/** JSON backup and leads CSV import with preview. */
export default function ImportSection({
  importPreview,
  setImportPreview,
  dragOver,
  setDragOver,
  handleImportFile,
  handleDrop,
  executeImport,
  handleCsvImport,
  fileInputRef,
  csvInputRef,
}: {
  importPreview: ImportPreview | null;
  setImportPreview: (p: ImportPreview | null) => void;
  dragOver: boolean;
  setDragOver: (v: boolean) => void;
  handleImportFile: (file: File) => void;
  handleDrop: (e: DragEvent) => void;
  executeImport: () => void;
  handleCsvImport: (e: ChangeEvent<HTMLInputElement>) => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  csvInputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <Section title="Import" icon={Upload}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* JSON Import */}
        <div className="space-y-3">
          <p className="text-xs font-medium text-fg-muted uppercase tracking-wide">JSON Backup</p>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex flex-col items-center justify-center gap-2 p-6 rounded-lg border-2 border-dashed cursor-pointer transition-colors ${
              dragOver
                ? "border-accent bg-accent-soft"
                : "border-line hover:border-line-strong bg-page"
            }`}
          >
            <Upload className="w-5 h-5 text-fg-subtle" />
            <span className="text-xs text-fg-subtle">Drop a .json backup or click to browse</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportFile(file);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            />
          </div>

          {importPreview && (
            <div className="rounded-lg border border-line bg-page p-4 space-y-3">
              <p className="text-xs font-medium text-fg-2">
                Preview: <span className="text-fg-muted">{importPreview.fileName}</span>
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <span className="text-fg-subtle">Leads: <span className="text-fg-2">{importPreview.counts.leads}</span></span>
                <span className="text-fg-subtle">Database: <span className="text-fg-2">{importPreview.counts.dbRecords}</span></span>
                <span className="text-fg-subtle">Canvass: <span className="text-fg-2">{importPreview.counts.canvassStops}</span></span>
                <span className="text-fg-subtle">Day Logs: <span className="text-fg-2">{importPreview.counts.dayLogs}</span></span>
                <span className="text-fg-subtle">Blocklist: <span className="text-fg-2">{importPreview.counts.blocklist}</span></span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={executeImport}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent hover:bg-accent-strong text-accent-on transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import
                </button>
                <button
                  onClick={() => setImportPreview(null)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-muted transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* CSV Import */}
        <div className="space-y-3">
          <p className="text-xs font-medium text-fg-muted uppercase tracking-wide">Leads CSV</p>
          <div className="rounded-lg border border-line bg-page p-4 space-y-3">
            <p className="text-xs text-fg-subtle">
              Import leads from a CSV file. Must include a "Name" column header. Matching columns will be mapped automatically.
            </p>
            <button
              onClick={() => csvInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent-soft hover:bg-accent/30 text-accent-fg border border-accent/30 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Choose CSV File
            </button>
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleCsvImport}
            />
          </div>
        </div>
      </div>
    </Section>
  );
}
