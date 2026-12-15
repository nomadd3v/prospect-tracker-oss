// "Export" settings section. Presentational only: scope view + record arrays + toast
// are owned by SettingsTab.

import { Download, FileSpreadsheet, FileJson, Globe } from "lucide-react";
import { Section, ExportCard } from "./shared";
import ScopePillSelector from "../../components/ui/ScopePillSelector";
import { useScopeView } from "../../hooks/useScopeView";
import {
  exportLeadsCsv,
  exportDbRecordsCsv,
  exportCanvassCsv,
  exportDayLogsCsv,
  exportFullBackup,
} from "../../lib/csvExport";
import { exportKmz } from "../../lib/kmzExport";
import type { useToast } from "../../components/ui/Toast";
import type { ProspectLead, CanvassStop, DbRecord, DayLog } from "../../types/prospect";

/** CSV/KMZ/JSON export buttons for the current scope. */
export default function ExportSection({
  exportView,
  leads,
  exportRecords,
  canvassStops,
  dayLogs,
  blocklist,
  coordCount,
  toast,
}: {
  exportView: ReturnType<typeof useScopeView>;
  leads: ProspectLead[];
  exportRecords: DbRecord[];
  canvassStops: CanvassStop[];
  dayLogs: DayLog[];
  blocklist: string[];
  coordCount: number;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  return (
    <Section title="Export" icon={Download}>
      <ScopePillSelector
        mode={exportView.mode}
        onChange={exportView.setMode}
        hasActiveList={exportView.hasActiveList}
        activeListName={exportView.activeListName}
        allCount={exportView.allCount}
        scopeCount={exportView.scopeCount}
      />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <ExportCard
          label="Leads CSV"
          count={leads.length}
          icon={FileSpreadsheet}
          disabled={leads.length === 0}
          onClick={async () => { const r = await exportLeadsCsv(leads); toast("success", `Exported ${leads.length} leads → ${r.location}`); }}
        />
        <ExportCard
          label="Database CSV"
          count={exportRecords.length}
          icon={FileSpreadsheet}
          disabled={exportRecords.length === 0}
          onClick={async () => { const r = await exportDbRecordsCsv(exportRecords); toast("success", `Exported ${exportRecords.length} records → ${r.location}`); }}
        />
        <ExportCard
          label="Canvass CSV"
          count={canvassStops.length}
          icon={FileSpreadsheet}
          disabled={canvassStops.length === 0}
          onClick={async () => { const r = await exportCanvassCsv(canvassStops); toast("success", `Exported ${canvassStops.length} stops → ${r.location}`); }}
        />
        <ExportCard
          label="Day Logs CSV"
          count={dayLogs.length}
          icon={FileSpreadsheet}
          disabled={dayLogs.length === 0}
          onClick={async () => { const r = await exportDayLogsCsv(dayLogs); toast("success", `Exported ${dayLogs.length} logs → ${r.location}`); }}
        />
        <ExportCard
          label="Full Backup"
          sublabel="JSON"
          count={leads.length + exportRecords.length + canvassStops.length}
          icon={FileJson}
          disabled={leads.length === 0 && exportRecords.length === 0 && canvassStops.length === 0}
          onClick={async () => {
            const r = await exportFullBackup({ leads, canvassStops, dbRecords: exportRecords, dayLogs, blocklist });
            toast("success", `Full backup → ${r.location}`);
          }}
        />
        <ExportCard
          label="KMZ"
          sublabel="Google Earth"
          count={coordCount}
          icon={Globe}
          disabled={coordCount === 0}
          onClick={async () => { const r = await exportKmz(exportRecords); toast("success", `Exported ${r.count} geolocated records → ${r.location}`); }}
        />
      </div>
    </Section>
  );
}
