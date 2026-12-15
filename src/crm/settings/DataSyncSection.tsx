// "Data Sync" settings section. Presentational only: all hooks/state stay owned by
// SettingsTab and are passed in as props, so this extraction is behavior-neutral.

import {
  Cloud,
  HardDrive,
  AlertTriangle,
  Shield,
  LinkIcon,
  Unlink,
  FolderOpen,
  FilePlus2,
} from "lucide-react";
import { Section } from "./shared";
import { statusBadge, relativeTime } from "./helpers";
import type { useFileSync } from "../../hooks/useFileSync";
import type { useSupabaseSync } from "../../hooks/useSupabaseSync";
import type { useToast } from "../../components/ui/Toast";

/** Cloud sync status and manual sync controls. */
export default function DataSyncSection({
  fileSync,
  supabaseSync,
  lastSupabaseSync,
  toast,
}: {
  fileSync: ReturnType<typeof useFileSync>;
  supabaseSync: ReturnType<typeof useSupabaseSync>;
  lastSupabaseSync: string;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  return (
    <Section title="Data Sync" icon={Cloud}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* File Sync Card */}
        <div className="rounded-lg border border-line bg-page p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-fg-muted" />
              <span className="text-sm font-medium text-fg">File Sync</span>
            </div>
            {statusBadge(fileSync.status)}
          </div>
          <p className="text-xs text-fg-subtle">Auto-saves CRM data to a JSON file every 1.5 seconds.</p>

          {!fileSync.isSupported ? (
            <div className="flex items-center gap-2 text-xs text-warn-fg bg-warn-soft rounded px-3 py-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              File sync requires Chrome or Edge
            </div>
          ) : fileSync.permState === "needs-permission" ? (
            <div className="space-y-2">
              <p className="text-xs text-fg-muted">File: <span className="text-fg-2">{fileSync.fileName}</span></p>
              <button
                onClick={() => fileSync.requestAccess()}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent hover:bg-accent-strong text-accent-on transition-colors"
              >
                <Shield className="w-3.5 h-3.5" />
                Grant Access
              </button>
            </div>
          ) : fileSync.isLinked ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs text-fg-2">
                <LinkIcon className="w-3 h-3 text-ok-fg" />
                <span className="truncate">{fileSync.fileName}</span>
              </div>
              <button
                onClick={() => { fileSync.unlinkFile(); toast("info", "File unlinked"); }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-muted hover:text-fg transition-colors"
              >
                <Unlink className="w-3.5 h-3.5" />
                Unlink
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={() => fileSync.linkFile()}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent-soft hover:bg-accent/30 text-accent-fg border border-accent/30 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Link File
              </button>
              <button
                onClick={() => fileSync.createNewFile()}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-muted hover:text-fg transition-colors"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Create New File
              </button>
            </div>
          )}
        </div>

        {/* Supabase Sync Card */}
        <div className="rounded-lg border border-line bg-page p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-fg-muted" />
              <span className="text-sm font-medium text-fg">Supabase Sync</span>
            </div>
            {statusBadge(supabaseSync.isEnabled ? supabaseSync.status : "disabled")}
          </div>

          {!supabaseSync.isEnabled ? (
            <div className="space-y-2">
              <p className="text-xs text-fg-subtle">Supabase sync not configured.</p>
              <div className="text-xs text-fg-subtle bg-surface rounded px-3 py-2 font-mono">
                Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {lastSupabaseSync && (
                <p className="text-xs text-fg-subtle">
                  Last synced: <span className="text-fg-muted">{relativeTime(lastSupabaseSync)}</span>
                </p>
              )}
              <p className="text-xs text-fg-subtle">
                Auto-sync active — all changes persist to Supabase in real time.
              </p>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}
