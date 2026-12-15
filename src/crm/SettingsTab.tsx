// Desk Settings tab: owns all settings hooks and state and composes the
// presentational sections in ./settings/ (sync, import/export, snapshots, rep, danger zone).
import { useState, useRef, useCallback, useEffect, type DragEvent, type ChangeEvent } from "react";
import { Settings } from "lucide-react";
import { useAppConfig } from "../hooks/useAppConfig";
import { useProspects } from "../store/ProspectStore";
import { useScopeView } from "../hooks/useScopeView";
import { useUiMode } from "../hooks/useUiMode";
import { useCurrentRep } from "../hooks/useCurrentRep";
import { getSupabase } from "../lib/supabase";
import { useSnapshots, type Snapshot } from "../hooks/useSnapshots";
import { useFileSync } from "../hooks/useFileSync";
import { useSupabaseSync } from "../hooks/useSupabaseSync";
import { getQueueLength, getDeadQueueLength, onQueueEvent } from "../lib/offlineQueue";
import { detectVersion, convertLegacyExport } from "../lib/legacyImport";
import type { Priority, Stage, ProspectLead, CanvassStop, DbRecord, DayLog } from "../types/prospect";
import { useToast } from "../components/ui/Toast";

import DataSyncSection from "./settings/DataSyncSection";
import FailedWritesSection from "./settings/FailedWritesSection";
import ExportSection from "./settings/ExportSection";
import ImportSection, { type ImportPreview } from "./settings/ImportSection";
import SnapshotsSection from "./settings/SnapshotsSection";
import BlocklistSection from "./settings/BlocklistSection";
import DisplaySection from "./settings/DisplaySection";
import RepFeaturesSection from "./settings/RepFeaturesSection";
import RepSection from "./settings/RepSection";
import RouteSettingsSection from "./settings/RouteSettingsSection";
import CanvassSettingsSection from "./settings/CanvassSettingsSection";
import DangerZoneSection from "./settings/DangerZoneSection";

// ---------------------------------------------------------------------------
// Main component
//
// Section internals were extracted into src/crm/settings/*Section.tsx
// as presentational components — every hook and
// piece of state stays owned here so this composition is behavior-identical
// to a single monolithic tab. FieldSettingsTab composes a lighter subset of
// these same section components.
// ---------------------------------------------------------------------------

export default function SettingsTab() {
  const { leads, canvassStops, dbRecords, dayLogs, blocklist, dispatch } = useProspects();
  // Export-only scope view. Pre-import / pre-reset snapshots intentionally keep
  // full-corpus dbRecords.
  const exportView = useScopeView("vpt.settings.exportScope");
  const exportRecords = exportView.records;
  const { getSnapshots, takeSnapshot, deleteSnapshot } = useSnapshots();
  const fileSync = useFileSync();
  const supabaseSync = useSupabaseSync();
  const { toast } = useToast();
  const { config: appConfig, update: updateAppConfig } = useAppConfig();
  const { mode, toggleUiMode, isOwner } = useUiMode();
  const repState = useCurrentRep();
  const currentRep = repState.state === "ready" ? repState.currentRep : null;
  const authEmail = repState.state === "ready" ? (repState.authUser.email ?? "") : "";

  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
  }

  // Local string buffers for number inputs — avoids the controlled-input problem
  // where Number("") = 0 fires mid-typing. Values sync from appConfig on load,
  // then save to appConfig only on blur.
  const [fillCountStr, setFillCountStr] = useState(String(appConfig.fillNearCount));
  const [fillRadiusStr, setFillRadiusStr] = useState(String(appConfig.fillNearRadius));
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setFillCountStr(String(appConfig.fillNearCount)); }, [appConfig.fillNearCount]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setFillRadiusStr(String(appConfig.fillNearRadius)); }, [appConfig.fillNearRadius]);

  // Snapshots state
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [restoreIdx, setRestoreIdx] = useState<number | null>(null);

  // Blocklist state
  const [blockTerm, setBlockTerm] = useState("");

  // Offline queue state — refreshed by queue events + a 2s poll so the rep
  // always sees current depth without us having to rewire the store.
  const [queueLen, setQueueLen] = useState(() => getQueueLength());
  const [deadLen, setDeadLen] = useState(() => getDeadQueueLength());
  useEffect(() => {
    const refresh = () => { setQueueLen(getQueueLength()); setDeadLen(getDeadQueueLength()); };
    const unsub = onQueueEvent(refresh);
    const interval = setInterval(refresh, 2000);
    return () => { unsub(); clearInterval(interval); };
  }, []);

  // Import state
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  // Route settings
  const [routeProvider, setRouteProvider] = useState<"google" | "waze">(
    () => (localStorage.getItem("bb-route-provider") as "google" | "waze") || "google"
  );
  const [homeAddress, setHomeAddress] = useState(
    () => localStorage.getItem("bb-home-address") || ""
  );
  const [officeAddress, setOfficeAddress] = useState(
    () => localStorage.getItem("bb-office-address") || ""
  );
  const [routexlUsername, setRoutexlUsername] = useState(
    () => localStorage.getItem("bb-routexl-username") || ""
  );
  const [routexlPassword, setRoutexlPassword] = useState(
    () => localStorage.getItem("bb-routexl-password") || ""
  );

  // Sub-tab navigation
  const [settingsTab, setSettingsTab] = useState<"app" | "data" | "manage">("app");

  // Danger zone confirmation
  const [clearConfirm, setClearConfirm] = useState(0); // 0 = idle, 1 = first click, 2 = confirmed

  // Supabase last synced
  const [lastSupabaseSync] = useState(
    () => localStorage.getItem("bb-supabase-at") || ""
  );

  // Load snapshots on mount and after mutations
  const refreshSnapshots = useCallback(() => {
    setSnapshots(getSnapshots());
  }, [getSnapshots]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshSnapshots();
  }, [refreshSnapshots]);

  // Persist route settings
  useEffect(() => {
    localStorage.setItem("bb-route-provider", routeProvider);
  }, [routeProvider]);

  useEffect(() => {
    localStorage.setItem("bb-home-address", homeAddress);
  }, [homeAddress]);

  useEffect(() => {
    localStorage.setItem("bb-office-address", officeAddress);
  }, [officeAddress]);

  useEffect(() => {
    localStorage.setItem("bb-routexl-username", routexlUsername);
  }, [routexlUsername]);

  useEffect(() => {
    localStorage.setItem("bb-routexl-password", routexlPassword);
  }, [routexlPassword]);

  // -----------------------------------------------------------------------
  // Import handlers
  // -----------------------------------------------------------------------

  const handleImportFile = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const raw = JSON.parse(e.target?.result as string);
        const version = detectVersion(raw);
        let data: Record<string, unknown>;

        if (version === "legacy-v1") {
          const converted = convertLegacyExport(raw);
          data = converted as unknown as Record<string, unknown>;
          toast("info", `Detected legacy format (v1) — converting ${converted.leads.length} leads, ${converted.canvassStops.length} canvass, ${converted.dbRecords.length} records`);
        } else {
          data = raw;
        }

        if (!data.leads && !data.canvassStops && !data.dbRecords) {
          toast("error", "Invalid backup file format");
          return;
        }
        setImportPreview({
          fileName: file.name,
          counts: {
            leads: (data.leads as unknown[])?.length ?? 0,
            canvassStops: (data.canvassStops as unknown[])?.length ?? 0,
            dbRecords: (data.dbRecords as unknown[])?.length ?? 0,
            dayLogs: (data.dayLogs as unknown[])?.length ?? 0,
            blocklist: (data.blocklist as unknown[])?.length ?? 0,
          },
          data,
        });
      } catch {
        toast("error", "Failed to parse JSON file");
      }
    };
    reader.readAsText(file);
  }, [toast]);

  const handleDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file && file.name.endsWith(".json")) {
      handleImportFile(file);
    } else {
      toast("error", "Please drop a .json backup file");
    }
  }, [handleImportFile, toast]);

  const executeImport = useCallback(() => {
    if (!importPreview) return;
    // Auto-snapshot before import
    takeSnapshot("Pre-import backup", { leads, canvassStops, dbRecords, dayLogs, blocklist });
    dispatch({
      type: "RESTORE_SNAPSHOT",
      data: {
        leads: (importPreview.data.leads as ProspectLead[]) ?? [],
        canvassStops: (importPreview.data.canvassStops as CanvassStop[]) ?? [],
        dbRecords: (importPreview.data.dbRecords as DbRecord[]) ?? [],
        dayLogs: (importPreview.data.dayLogs as DayLog[]) ?? [],
        blocklist: (importPreview.data.blocklist as string[]) ?? blocklist,
      },
    });
    toast("success", `Imported data from ${importPreview.fileName}`);
    setImportPreview(null);
    refreshSnapshots();
  }, [importPreview, leads, canvassStops, dbRecords, dayLogs, blocklist, takeSnapshot, dispatch, toast, refreshSnapshots]);

  const handleCsvImport = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const lines = text.trim().split("\n");
        if (lines.length < 2) {
          toast("error", "CSV file is empty or has no data rows");
          return;
        }
        const headers = lines[0].split(",").map((h) => h.replace(/"/g, "").trim().toLowerCase());
        const nameIdx = headers.findIndex((h) => h === "name");
        if (nameIdx === -1) {
          toast("error", "CSV must have a 'Name' column");
          return;
        }
        // Auto-snapshot
        takeSnapshot("Pre-CSV-import backup", { leads, canvassStops, dbRecords, dayLogs, blocklist });

        const imported = lines.slice(1).map((line) => {
          const cols = line.split(",").map((c) => c.replace(/"/g, "").trim());
          return {
            name: cols[nameIdx] || "Unknown",
            contact: cols[headers.indexOf("contact")] || "",
            owner: cols[headers.indexOf("owner")] || "",
            phone: cols[headers.indexOf("phone")] || "",
            email: cols[headers.indexOf("email")] || "",
            address: cols[headers.indexOf("address")] || "",
            city: cols[headers.indexOf("city")] || "",
            state: cols[headers.indexOf("state")] || "",
            zip: cols[headers.indexOf("zip")] || "",
            type: cols[headers.indexOf("type")] || "Other",
            value: Number(cols[headers.indexOf("value")]) || 0,
            monthlyRecurring: Number(cols[headers.indexOf("monthly recurring")]) || 0,
            source: cols[headers.indexOf("source")] || "Other",
            priority: (cols[headers.indexOf("priority")] || "warm") as Priority,
            stage: (cols[headers.indexOf("stage")] || "new") as Stage,
            website: cols[headers.indexOf("website")] || "",
            followUpDate: cols[headers.indexOf("follow-up date")] || "",
            lastContact: cols[headers.indexOf("last contact")] || "",
            referredBy: cols[headers.indexOf("referred by")] || "",
            tags: (cols[headers.indexOf("tags")] || "").split(";").map((t: string) => t.trim()).filter(Boolean),
            notes: cols[headers.indexOf("notes")] || "",
          };
        });
        dispatch({ type: "IMPORT_LEADS", leads: imported as import("../types/prospect").ProspectLead[] });
        toast("success", `Imported ${imported.length} leads from CSV`);
        refreshSnapshots();
      } catch {
        toast("error", "Failed to parse CSV file");
      }
    };
    reader.readAsText(file);
    // Reset input
    if (csvInputRef.current) csvInputRef.current.value = "";
  }, [leads, canvassStops, dbRecords, dayLogs, blocklist, takeSnapshot, dispatch, toast, refreshSnapshots]);

  // -----------------------------------------------------------------------
  // Counts for export section
  // -----------------------------------------------------------------------

  const coordCount = exportRecords.filter((r) => r.lat && r.lng).length;

  // -----------------------------------------------------------------------
  // Render
  // -----------------------------------------------------------------------

  return (
    <>
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Settings className="w-5 h-5 text-accent-fg" />
        <h1 className="text-lg font-semibold text-fg-strong">Settings & Data Management</h1>
      </div>

      {/* Sub-tab pill row */}
      <div className="flex gap-2 mb-4">
        {(["app", "data", "manage"] as const).map((t) => (
          <button key={t} onClick={() => setSettingsTab(t)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              settingsTab === t ? "bg-accent text-accent-on" : "bg-surface text-fg-muted hover:text-fg border border-line"
            }`}>
            {t === "app" ? "App" : t === "data" ? "Data" : "Manage"}
          </button>
        ))}
      </div>

      {/* ── Data tab: Data Sync, Failed Writes, Export, Import, Snapshots ─ */}
      {settingsTab === "data" && <>

      <DataSyncSection fileSync={fileSync} supabaseSync={supabaseSync} lastSupabaseSync={lastSupabaseSync} toast={toast} />

      <FailedWritesSection queueLen={queueLen} deadLen={deadLen} toast={toast} />

      <ExportSection
        exportView={exportView}
        leads={leads}
        exportRecords={exportRecords}
        canvassStops={canvassStops}
        dayLogs={dayLogs}
        blocklist={blocklist}
        coordCount={coordCount}
        toast={toast}
      />

      <ImportSection
        importPreview={importPreview}
        setImportPreview={setImportPreview}
        dragOver={dragOver}
        setDragOver={setDragOver}
        handleImportFile={handleImportFile}
        handleDrop={handleDrop}
        executeImport={executeImport}
        handleCsvImport={handleCsvImport}
        fileInputRef={fileInputRef}
        csvInputRef={csvInputRef}
      />

      <SnapshotsSection
        snapshots={snapshots}
        snapshotLabel={snapshotLabel}
        setSnapshotLabel={setSnapshotLabel}
        restoreIdx={restoreIdx}
        setRestoreIdx={setRestoreIdx}
        takeSnapshot={takeSnapshot}
        deleteSnapshot={deleteSnapshot}
        refreshSnapshots={refreshSnapshots}
        dispatch={dispatch}
        leads={leads}
        canvassStops={canvassStops}
        dbRecords={dbRecords}
        dayLogs={dayLogs}
        blocklist={blocklist}
        toast={toast}
      />

      </>}

      {/* ── Manage tab: Blocklist, Danger Zone ────────────────────────────── */}
      {settingsTab === "manage" && <>

      <BlocklistSection blocklist={blocklist} blockTerm={blockTerm} setBlockTerm={setBlockTerm} dispatch={dispatch} toast={toast} />

      </>}

      {/* ── App tab: Display, Route Settings, Canvass ──────────────────── */}
      {settingsTab === "app" && <>

      <DisplaySection mode={mode} toggleUiMode={toggleUiMode} isOwner={isOwner} />
      <RepFeaturesSection />

      <RepSection currentRep={currentRep} authEmail={authEmail} onSignOut={handleSignOut} />

      <RouteSettingsSection
        routeProvider={routeProvider}
        setRouteProvider={setRouteProvider}
        homeAddress={homeAddress}
        setHomeAddress={setHomeAddress}
        officeAddress={officeAddress}
        setOfficeAddress={setOfficeAddress}
        routexlUsername={routexlUsername}
        setRoutexlUsername={setRoutexlUsername}
        routexlPassword={routexlPassword}
        setRoutexlPassword={setRoutexlPassword}
      />

      <CanvassSettingsSection
        fillCountStr={fillCountStr}
        setFillCountStr={setFillCountStr}
        onFillCountBlur={() => {
          const n = Number(fillCountStr);
          if (!isNaN(n)) updateAppConfig({ fillNearCount: n });
        }}
        fillRadiusStr={fillRadiusStr}
        setFillRadiusStr={setFillRadiusStr}
        onFillRadiusBlur={() => {
          const n = Number(fillRadiusStr);
          if (!isNaN(n)) updateAppConfig({ fillNearRadius: n });
        }}
      />

      </>}

      {/* Danger Zone — part of Manage tab */}
      {settingsTab === "manage" && (
        <DangerZoneSection
          clearConfirm={clearConfirm}
          setClearConfirm={setClearConfirm}
          dispatch={dispatch}
          toast={toast}
          takeSnapshot={takeSnapshot}
          refreshSnapshots={refreshSnapshots}
          leads={leads}
          canvassStops={canvassStops}
          dbRecords={dbRecords}
          dayLogs={dayLogs}
          blocklist={blocklist}
        />
      )}
    </div>
    </>
  );
}
