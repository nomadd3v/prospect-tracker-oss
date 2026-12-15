// Panel for running Outscraper scrape tasks (API key, config, status polling) and importing the results into the database corpus.
import { useState, useEffect, useRef, useCallback } from "react";
import {
  Key, Eye, EyeOff, ExternalLink, Search, MapPin, Tag,
  Settings, ChevronDown, ChevronUp, RefreshCw, Trash2,
  Download, Clock, CheckCircle2, AlertTriangle, XCircle, Loader2,
  Send, Database, Zap, ToggleLeft, ToggleRight, Save, Info,
} from "lucide-react";
import {
  loadOsApiKey, saveOsApiKey,
  loadOsConfig, saveOsConfig,
  loadOsTasks, saveOsTasks,
  fetchOsTasksFromDb, upsertOsTaskToDb,
  archiveRawScrape,
  lookupZips, buildQueries, submitScrape, getTaskStatus,
  processOutscraperRows,
  type OsConfig, type OsTask,
} from "../lib/outscraper";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import GooglePlacesKeyRow from "./GooglePlacesKeyRow";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function maskKey(key: string): string {
  if (key.length <= 4) return "****";
  return "*".repeat(key.length - 4) + key.slice(-4);
}

const POLL_INTERVAL = 30_000;

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function OutscraperPanel() {
  const { dbRecords, blocklist, dispatch } = useProspects();
  const { toast } = useToast();

  // --- API Key ---
  const [apiKey, setApiKey] = useState(loadOsApiKey);
  const [keyInput, setKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);

  // --- Config ---
  const [config, setConfig] = useState<OsConfig>(loadOsConfig);
  const [configOpen, setConfigOpen] = useState(false);

  // --- Scrape form ---
  const [city, setCity] = useState("Springfield");
  const [state, setState] = useState("IL");
  const [allZips, setAllZips] = useState<string[]>([]);
  const [selectedZips, setSelectedZips] = useState<Set<string>>(new Set());
  const [zipLoading, setZipLoading] = useState(false);
  const [categories, setCategories] = useState(config.categories);
  const [scrapeSubmitting, setScrapeSubmitting] = useState(false);

  // --- Tasks ---
  // Optimistic local state seeded from localStorage; Supabase is canonical.
  const [tasks, setTasks] = useState<OsTask[]>(loadOsTasks);
  const [polling, setPolling] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // --- Import preview ---
  const [previewTask, setPreviewTask] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{
    added: number; dupes: number; records: unknown[];
  } | null>(null);

  // On mount: load canonical task list from Supabase; fall back to localStorage.
  useEffect(() => {
    let cancelled = false;
    fetchOsTasksFromDb().then((remote) => {
      if (cancelled || !remote) return;
      // Merge: remote rows are canonical for status/recordCount;
      // preserve local importCounts/imported flags (not stored in DB).
      setTasks((local) => {
        const localById = new Map(local.map((t) => [t.taskId, t]));
        return remote.map((r) => ({
          ...r,
          imported: localById.get(r.taskId)?.imported ?? false,
          importCounts: localById.get(r.taskId)?.importCounts ?? null,
          error: localById.get(r.taskId)?.error ?? "",
        }));
      });
    });
    return () => { cancelled = true; };
  }, []);

  // Mirror to localStorage whenever tasks change (offline fallback).
  useEffect(() => { saveOsTasks(tasks); }, [tasks]);

  // Auto-poll for pending tasks
  const pollPending = useCallback(async () => {
    if (!apiKey) return;
    const pending = tasks.filter((t) => t.status === "pending");
    if (pending.length === 0) return;

    setPolling(true);
    const updated = [...tasks];
    for (const task of pending) {
      try {
        const result = await getTaskStatus(apiKey, task.taskId);
        const idx = updated.findIndex((t) => t.taskId === task.taskId);
        if (idx === -1) continue;

        if (result.status === "completed" && result.data) {
          updated[idx] = {
            ...updated[idx],
            status: "completed",
            resultData: result.data,
            recordCount: result.data.length,
          };
          upsertOsTaskToDb(updated[idx]).catch(() => undefined);
          toast("success", `Task "${task.city}" completed — ${result.data.length} records`);
        } else if (result.status === "failed") {
          updated[idx] = { ...updated[idx], status: "failed", error: result.error ?? "Unknown" };
          upsertOsTaskToDb(updated[idx]).catch(() => undefined);
          toast("error", `Task "${task.city}" failed`);
        } else if (result.status === "expired") {
          updated[idx] = { ...updated[idx], status: "expired" };
          upsertOsTaskToDb(updated[idx]).catch(() => undefined);
        }
      } catch {
        // silently skip on network error
      }
    }
    setTasks(updated);
    setPolling(false);
  }, [apiKey, tasks, toast]);

  useEffect(() => {
    if (tasks.some((t) => t.status === "pending") && apiKey) {
      pollRef.current = setInterval(pollPending, POLL_INTERVAL);
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [tasks, apiKey, pollPending]);

  // -----------------------------------------------------------------------
  // Handlers
  // -----------------------------------------------------------------------

  const handleSaveKey = () => {
    if (!keyInput.trim()) return;
    saveOsApiKey(keyInput.trim());
    setApiKey(keyInput.trim());
    setKeyInput("");
    toast("success", "API key saved");
  };

  const handleClearKey = () => {
    saveOsApiKey("");
    setApiKey("");
    setKeyInput("");
    toast("info", "API key cleared");
  };

  const handleLookupZips = async () => {
    setZipLoading(true);
    try {
      const zips = await lookupZips(city, state);
      setAllZips(zips);
      setSelectedZips(new Set(zips));
      if (zips.length === 0) toast("warning", "No ZIP codes found for that city/state");
      else toast("success", `Found ${zips.length} ZIP codes`);
    } catch {
      toast("error", "ZIP lookup failed");
    } finally {
      setZipLoading(false);
    }
  };

  const toggleZip = (zip: string) => {
    setSelectedZips((prev) => {
      const next = new Set(prev);
      if (next.has(zip)) next.delete(zip); else next.add(zip);
      return next;
    });
  };

  const activeZips = allZips.filter((z) => selectedZips.has(z));
  const queries = activeZips.length > 0
    ? buildQueries(activeZips, city, state, categories)
    : [];

  const handleSubmitScrape = async () => {
    if (!apiKey) { toast("error", "Set your API key first"); return; }
    if (queries.length === 0) { toast("warning", "No queries — look up ZIPs first"); return; }

    setScrapeSubmitting(true);
    try {
      const result = await submitScrape(apiKey, `${city}, ${state}`, queries, config);
      const newTask: OsTask = {
        taskId: result.taskId,
        queueTaskId: result.taskId,
        city,
        state,
        zips: activeZips.join(", "),
        queryCount: result.queryCount,
        submittedAt: new Date().toISOString(),
        status: "pending",
        resultData: null,
        recordCount: 0,
        imported: false,
        importCounts: null,
        error: "",
      };
      setTasks((prev) => [newTask, ...prev]);
      // Persist to Supabase so task survives device switch — best-effort.
      upsertOsTaskToDb(newTask).catch((err: unknown) => {
        console.warn("[OutscraperPanel] os_tasks upsert failed:", err);
      });
      toast("success", `Scrape submitted — ${result.queryCount} queries`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Scrape submission failed");
    } finally {
      setScrapeSubmitting(false);
    }
  };

  const handleSaveConfig = () => {
    const cfg = { ...config, categories };
    saveOsConfig(cfg);
    setConfig(cfg);
    toast("success", "Configuration saved");
  };

  const handleDeleteTask = (taskId: string) => {
    setTasks((prev) => prev.filter((t) => t.taskId !== taskId));
    if (previewTask === taskId) { setPreviewTask(null); setPreviewResult(null); }
    toast("info", "Task deleted");
  };

  const handleRetry = async (task: OsTask) => {
    if (!apiKey) return;
    const zips = task.zips.split(", ");
    const retryQueries = buildQueries(zips, task.city, task.state, config.categories);
    try {
      const result = await submitScrape(apiKey, `${task.city}, ${task.state}`, retryQueries, config);
      const newTask: OsTask = {
        taskId: result.taskId,
        queueTaskId: result.taskId,
        city: task.city,
        state: task.state,
        zips: task.zips,
        queryCount: result.queryCount,
        submittedAt: new Date().toISOString(),
        status: "pending",
        resultData: null,
        recordCount: 0,
        imported: false,
        importCounts: null,
        error: "",
      };
      setTasks((prev) => [newTask, ...prev.filter((t) => t.taskId !== task.taskId)]);
      upsertOsTaskToDb(newTask).catch(() => undefined);
      toast("success", "Retry submitted");
    } catch {
      toast("error", "Retry failed");
    }
  };

  const handleImportPreview = (task: OsTask) => {
    if (!task.resultData) return;
    const area = `${task.city}, ${task.state}`;
    const result = processOutscraperRows(task.resultData, area, dbRecords, blocklist);
    setPreviewTask(task.taskId);
    setPreviewResult({ added: result.added, dupes: result.dupes, records: result.records });
  };

  const handleConfirmImport = () => {
    if (!previewTask || !previewResult) return;

    // Archive raw scrape data before mutating db_records (best-effort).
    const task = tasks.find((t) => t.taskId === previewTask);
    if (task?.resultData && task.resultData.length > 0) {
      archiveRawScrape(previewTask, task.resultData).then((summary) => {
        if (summary.errors.length > 0) {
          console.warn("[OutscraperPanel] archiveRawScrape errors:", summary.errors);
          toast("warning", "Raw data archive had errors — import continuing");
        }
      }).catch((err: unknown) => {
        // archiveRawScrape itself never throws, but guard defensively.
        console.warn("[OutscraperPanel] archiveRawScrape threw unexpectedly:", err);
      });
    }

    dispatch({ type: "ADD_DB_RECORDS", records: previewResult.records as never[] });
    const importedTask: OsTask = {
      ...(task ?? tasks.find((t) => t.taskId === previewTask)!),
      imported: true,
      importCounts: {
        added: previewResult.added,
        updated: 0,
        dupes: previewResult.dupes,
      },
    };
    setTasks((prev) =>
      prev.map((t) => (t.taskId === previewTask ? importedTask : t)),
    );
    // Mark task as imported in Supabase too.
    if (task) {
      upsertOsTaskToDb({ ...task, status: "completed", recordCount: previewResult.added }).catch(
        (err: unknown) => { console.warn("[OutscraperPanel] os_tasks import upsert failed:", err); },
      );
    }
    toast("success", `Imported ${previewResult.added} records`);
    setPreviewTask(null);
    setPreviewResult(null);
  };

  const handlePollNow = () => { pollPending(); };

  // -----------------------------------------------------------------------
  // Toggle helper
  // -----------------------------------------------------------------------

  const Toggle = ({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) => (
    <button onClick={onToggle} className="flex items-center gap-2 text-sm text-fg-2 hover:text-fg-strong transition-colors">
      {on ? <ToggleRight className="w-5 h-5 text-accent-fg" /> : <ToggleLeft className="w-5 h-5 text-fg-subtle" />}
      {label}
    </button>
  );

  // -----------------------------------------------------------------------
  // Status badge
  // -----------------------------------------------------------------------

  const StatusBadge = ({ status }: { status: OsTask["status"] }) => {
    const map = {
      pending: "bg-warn-soft text-warn-fg border-warn/30",
      completed: "bg-ok-soft text-ok-fg border-ok/30",
      failed: "bg-danger-soft text-danger-fg border-danger/30",
      expired: "bg-raised text-fg-muted border-line",
    };
    const icons = {
      pending: <Loader2 className="w-3 h-3 animate-spin" />,
      completed: <CheckCircle2 className="w-3 h-3" />,
      failed: <XCircle className="w-3 h-3" />,
      expired: <Clock className="w-3 h-3" />,
    };
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full border ${map[status]}`}>
        {icons[status]} {status}
      </span>
    );
  };

  // -----------------------------------------------------------------------
  // Render
  // -----------------------------------------------------------------------

  // No API key — show setup
  if (!apiKey) {
    return (
      <div className="space-y-6">
        <div className="bg-surface border border-line rounded-xl p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 rounded-lg bg-accent-soft">
              <Key className="w-5 h-5 text-accent-fg" />
            </div>
            <div>
              <h3 className="text-fg-strong font-semibold">Outscraper API Setup</h3>
              <p className="text-sm text-fg-muted">Connect your Outscraper account to discover local business prospects</p>
            </div>
          </div>

          <div className="bg-page rounded-lg p-4 mb-4 border border-line">
            <div className="flex items-start gap-3">
              <Info className="w-4 h-4 text-accent-fg mt-0.5 shrink-0" />
              <div className="text-sm text-fg-muted space-y-1">
                <p>1. Create an account at <a href="https://outscraper.com" target="_blank" rel="noreferrer" className="text-accent-fg hover:underline">outscraper.com</a></p>
                <p>2. Navigate to your API dashboard and copy your API key</p>
                <p>3. Paste it below to start scraping business data</p>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="password"
              placeholder="Paste your Outscraper API key..."
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveKey()}
              className="flex-1 px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm placeholder:text-fg-subtle focus:border-accent focus:outline-none"
            />
            <button
              onClick={handleSaveKey}
              disabled={!keyInput.trim()}
              className="px-4 py-2 rounded-lg bg-accent text-accent-on text-sm font-medium hover:bg-accent/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Save Key
            </button>
          </div>
          <a
            href="https://outscraper.com"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-fg-subtle hover:text-accent-fg mt-3 transition-colors"
          >
            <ExternalLink className="w-3 h-3" /> Sign up for Outscraper
          </a>
        </div>
        <GooglePlacesKeyRow />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Secondary-path signpost (Goal 2: demote in-app scraping) ──────── */}
      <div className="rounded-xl border border-warn/20 bg-warn-soft px-4 py-3 text-xs text-warn-fg">
        <span className="font-semibold text-warn-fg">Quick pull — secondary path.</span>{" "}
        The primary funnel is an external Outscraper export, curated
        and then loaded through <span className="text-warn-fg font-medium">Curated leads import</span> (Database → Import / Export),
        which only adds vetted HIGH/MID leads. Use live scraping here for one-off field pulls.
      </div>

      {/* ── API Key Section ─────────────────────────────────────────────── */}
      <div className="bg-surface border border-line rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <div className="flex items-center gap-3">
            <Key className="w-4 h-4 text-accent-fg" />
            <div className="flex items-center gap-2">
              <span className="text-sm text-fg-muted">API Key:</span>
              <code className="text-sm text-fg-2 font-mono">
                {showKey ? apiKey : maskKey(apiKey)}
              </code>
              <button onClick={() => setShowKey(!showKey)} className="text-fg-subtle hover:text-fg-2">
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-ok-soft text-ok-fg border border-ok/30">
              <CheckCircle2 className="w-3 h-3" /> configured
            </span>
          </div>
          <button onClick={handleClearKey} className="text-xs text-fg-subtle hover:text-danger-fg transition-colors">
            Clear Key
          </button>
        </div>
      </div>
      <GooglePlacesKeyRow />

      {/* ── New Scrape Section ──────────────────────────────────────────── */}
      <div className="bg-surface border border-line rounded-xl p-5">
        <h3 className="text-fg-strong font-semibold mb-4 flex items-center gap-2">
          <Search className="w-4 h-4 text-accent-fg" />
          New Scrape
        </h3>

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">City</label>
            <div className="relative">
              <MapPin className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-fg-subtle" />
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">State</label>
            <input
              value={state}
              onChange={(e) => setState(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <button
          onClick={handleLookupZips}
          disabled={zipLoading || !city.trim() || !state.trim()}
          className="mb-3 px-3 py-1.5 rounded-lg bg-accent-soft text-accent-fg text-sm font-medium hover:bg-accent-soft/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
        >
          {zipLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
          Lookup ZIPs
        </button>

        {/* ZIP chips */}
        {allZips.length > 0 && (
          <div className="mb-3">
            <label className="block text-xs text-fg-subtle mb-1.5">
              ZIP Codes ({selectedZips.size}/{allZips.length} selected)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {allZips.map((zip) => {
                const active = selectedZips.has(zip);
                return (
                  <button
                    key={zip}
                    onClick={() => toggleZip(zip)}
                    className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors border ${
                      active
                        ? "bg-accent-soft text-accent-fg border-accent/30"
                        : "bg-page text-fg-subtle border-line line-through"
                    }`}
                  >
                    {zip}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mb-3">
          <label className="block text-xs text-fg-subtle mb-1">Categories (comma-separated)</label>
          <div className="relative">
            <Tag className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-fg-subtle" />
            <input
              value={categories}
              onChange={(e) => setCategories(e.target.value)}
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        {/* Query preview + submit */}
        <div className="flex flex-wrap items-center gap-2 justify-between bg-page rounded-lg px-4 py-3 border border-line">
          <div className="text-sm text-fg-muted">
            <span className="text-fg-strong font-medium">{queries.length}</span> queries
            {activeZips.length > 0 && (
              <span className="text-fg-subtle ml-2">
                ({activeZips.length} ZIPs x {categories.split(",").filter((c) => c.trim()).length} categories)
              </span>
            )}
          </div>
          <button
            onClick={handleSubmitScrape}
            disabled={scrapeSubmitting || queries.length === 0}
            className="px-4 py-2 rounded-lg bg-accent text-accent-on text-sm font-medium hover:bg-accent/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
          >
            {scrapeSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Submit Scrape
          </button>
        </div>
      </div>

      {/* ── Configuration Section ──────────────────────────────────────── */}
      <div className="bg-surface border border-line rounded-xl">
        <button
          onClick={() => setConfigOpen(!configOpen)}
          className="w-full flex items-center justify-between px-5 py-3 text-sm font-medium text-fg-2 hover:text-fg-strong transition-colors"
        >
          <span className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-fg-subtle" />
            Configuration
          </span>
          {configOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {configOpen && (
          <div className="px-5 pb-5 space-y-4 border-t border-line pt-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-fg-subtle mb-1">ZIP Batch Size</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={config.zipBatchSize || ""}
                  onChange={(e) => setConfig((c) => ({ ...c, zipBatchSize: Number(e.target.value) }))}
                  onBlur={() => setConfig((c) => ({ ...c, zipBatchSize: Math.max(1, Math.min(50, c.zipBatchSize || 5)) }))}
                  className="w-full px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-fg-subtle mb-1">Min Rating (0-5)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.5}
                  value={config.minRating || ""}
                  onChange={(e) => setConfig((c) => ({ ...c, minRating: Number(e.target.value) }))}
                  onBlur={() => setConfig((c) => ({ ...c, minRating: Math.max(0, Math.min(5, c.minRating || 0)) }))}
                  className="w-full px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-fg-subtle mb-1">Min Reviews</label>
                <input
                  type="number"
                  min={0}
                  value={config.minReviews || ""}
                  onChange={(e) => setConfig((c) => ({ ...c, minReviews: Number(e.target.value) }))}
                  onBlur={() => setConfig((c) => ({ ...c, minReviews: Math.max(0, c.minReviews || 0) }))}
                  className="w-full px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <Toggle
                on={config.useEnrichments}
                onToggle={() => setConfig((c) => ({ ...c, useEnrichments: !c.useEnrichments }))}
                label="Use enrichments (emails & contacts)"
              />
              <Toggle
                on={config.exactMatch}
                onToggle={() => setConfig((c) => ({ ...c, exactMatch: !c.exactMatch }))}
                label="Exact match"
              />
              <Toggle
                on={config.usePhoneEnricher}
                onToggle={() => setConfig((c) => ({ ...c, usePhoneEnricher: !c.usePhoneEnricher }))}
                label="Phone enricher"
              />
              <Toggle
                on={config.useCompanyData}
                onToggle={() => setConfig((c) => ({ ...c, useCompanyData: !c.useCompanyData }))}
                label="Company data"
              />
              <Toggle
                on={config.autoImport}
                onToggle={() => setConfig((c) => ({ ...c, autoImport: !c.autoImport }))}
                label="Auto-import completed results"
              />
            </div>

            <button
              onClick={handleSaveConfig}
              className="px-4 py-2 rounded-lg bg-accent text-accent-on text-sm font-medium hover:bg-accent/80 transition-colors flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Configuration
            </button>
          </div>
        )}
      </div>

      {/* ── Task Manager Section ──────────────────────────────────────── */}
      <div className="bg-surface border border-line rounded-xl p-5">
        <div className="flex flex-wrap items-center gap-2 justify-between mb-4">
          <h3 className="text-fg-strong font-semibold flex items-center gap-2">
            <Database className="w-4 h-4 text-accent-fg" />
            Tasks
            {tasks.length > 0 && (
              <span className="text-xs text-fg-subtle font-normal">({tasks.length})</span>
            )}
          </h3>
          <div className="flex items-center gap-2">
            {tasks.some((t) => t.status === "pending") && (
              <button
                onClick={handlePollNow}
                disabled={polling}
                className="px-3 py-1.5 rounded-lg bg-accent-soft text-accent-fg text-xs font-medium hover:bg-accent-soft/80 disabled:opacity-40 transition-colors flex items-center gap-1"
              >
                {polling ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                Poll Now
              </button>
            )}
            <button
              onClick={handlePollNow}
              disabled={polling}
              className="px-3 py-1.5 rounded-lg bg-page border border-line text-fg-muted text-xs hover:text-fg-strong transition-colors flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${polling ? "animate-spin" : ""}`} /> Refresh All
            </button>
          </div>
        </div>

        {tasks.length === 0 ? (
          <div className="text-center py-10">
            <Search className="w-8 h-8 text-fg-subtle mx-auto mb-2" />
            <p className="text-sm text-fg-subtle">No scrape tasks yet</p>
            <p className="text-xs text-fg-subtle mt-1">Submit a scrape above to get started</p>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => (
              <div
                key={task.taskId}
                className={`rounded-lg border p-4 transition-colors ${
                  previewTask === task.taskId
                    ? "bg-accent-soft border-accent/30"
                    : "bg-page border-line"
                }`}
              >
                {/* Task header */}
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-medium text-fg-strong">
                        {task.city}, {task.state}
                      </span>
                      <StatusBadge status={task.status} />
                    </div>
                    <div className="flex items-center gap-3 text-xs text-fg-subtle">
                      <span>{task.queryCount} queries</span>
                      <span>{task.zips.split(", ").length} ZIPs</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {relativeTime(task.submittedAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(task.status === "failed" || task.status === "expired") && (
                      <button
                        onClick={() => handleRetry(task)}
                        className="p-1.5 rounded-md text-fg-subtle hover:text-warn-fg hover:bg-warn/10 transition-colors"
                        title="Retry"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => handleDeleteTask(task.taskId)}
                      className="p-1.5 rounded-md text-fg-subtle hover:text-danger-fg hover:bg-danger/10 transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Error message */}
                {task.status === "failed" && task.error && (
                  <div className="flex items-center gap-1.5 text-xs text-danger-fg bg-danger-soft rounded-md px-2.5 py-1.5 mb-2">
                    <AlertTriangle className="w-3 h-3 shrink-0" /> {task.error}
                  </div>
                )}

                {/* Completed: import controls */}
                {task.status === "completed" && !task.imported && (
                  <div className="mt-2">
                    {previewTask === task.taskId && previewResult ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-4 text-xs">
                          <span className="text-ok-fg">
                            +{previewResult.added} to add
                          </span>
                          <span className="text-fg-subtle">
                            {previewResult.dupes} dupes skipped
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={handleConfirmImport}
                            className="px-3 py-1.5 rounded-lg bg-ok text-ok-on text-xs font-medium hover:bg-ok/80 transition-colors flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" /> Confirm Import
                          </button>
                          <button
                            onClick={() => { setPreviewTask(null); setPreviewResult(null); }}
                            className="px-3 py-1.5 rounded-lg bg-surface border border-line text-fg-muted text-xs hover:text-fg-strong transition-colors"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => handleImportPreview(task)}
                        className="px-3 py-1.5 rounded-lg bg-accent-soft text-accent-fg text-xs font-medium hover:bg-accent-soft/80 transition-colors flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> Import Results
                        <span className="text-fg-subtle ml-1">({task.recordCount} records)</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Imported: show counts */}
                {task.imported && task.importCounts && (
                  <div className="flex items-center gap-3 mt-2 text-xs">
                    <span className="flex items-center gap-1 text-ok-fg">
                      <CheckCircle2 className="w-3 h-3" /> Imported
                    </span>
                    <span className="text-fg-subtle">
                      {task.importCounts.added} added
                    </span>
                    {task.importCounts.dupes > 0 && (
                      <span className="text-fg-subtle">
                        {task.importCounts.dupes} dupes
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
