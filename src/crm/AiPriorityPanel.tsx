// AI Prioritization Panel: asks the rank endpoint to pick and order the best
// unworked database records for a day, then lets the rep apply the shortlist.
//
// Notes:
//   - No client rank cache (Anthropic prompt caching covers the prefix cost).
//   - DbRecord ids are raw place_ids; canvass stops link back through fromDbId.
//   - metadata.grp='ai-seed' is written with a direct Supabase patch, since the
//     DbRecord app type does not carry metadata.
//   - The mode toggle is a radio-style selector, not a button (pills read as actions).
//   - usage.outputTokens is checked before the response is trusted.

import { useMemo, useState, useRef } from "react";
import { Bot, ChevronDown, ChevronUp, MapPin } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useScopedRecords } from "../hooks/useScopedRecords";
import { useToast } from "../components/ui/Toast";
import {
  buildCandidatePayload,
  callRankService,
  type AiMode,
  type AiResponse,
  type CandidateEntry,
  type GeoPoint,
  type RankShortlistEntry,
} from "../data/aiRanking";
import { getSupabase } from "../lib/supabase";
import { rankUrl } from "../lib/apiBase";
import { localTodayStr } from "../lib/date";
import type { DbPriority } from "../types/prospect";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ENDPOINT = rankUrl();

const PRIORITY_CONFIG: Record<DbPriority, { label: string; colorClass: string; icon?: string }> = {
  fire:  { label: "Fire", colorClass: "text-danger-fg",    icon: "🔥" },
  hot:   { label: "Hot",  colorClass: "text-hot-fg" },
  warm:  { label: "Warm", colorClass: "text-warn-fg" },
  cold:  { label: "Cold", colorClass: "text-accent-fg"   },
  dead:  { label: "Dead", colorClass: "text-fg-subtle"  },
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function AiPriorityPanel() {
  const { canvassStops, blocklist, dispatch } = useProspects();
  const scopedRecords = useScopedRecords();
  const dbRecords = useMemo(() => scopedRecords.filter((r) => !r.inactive), [scopedRecords]);
  const { toast } = useToast();

  const [mode, setMode] = useState<AiMode>("rank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showContext, setShowContext] = useState(false);
  const [userContext, setUserContext] = useState("");
  const [useLocation, setUseLocation] = useState(false);
  const [capturedLocation, setCapturedLocation] = useState<GeoPoint | null>(null);
  const [radiusMiles, setRadiusMiles] = useState(5);

  const abortRef = useRef<AbortController | null>(null);

  const effectiveLocation = useLocation ? capturedLocation : null;
  const effectiveRadius = useLocation ? radiusMiles : 0;

  const candidates = useMemo(
    () =>
      buildCandidatePayload(dbRecords, canvassStops, blocklist, {
        currentLocation: effectiveLocation,
        radiusMiles: effectiveRadius,
      }),
    [dbRecords, canvassStops, blocklist, effectiveLocation, effectiveRadius],
  );

  const recordsById = useMemo(
    () => new Map(dbRecords.map((r) => [r.id, r])),
    [dbRecords],
  );

  // ---------------------------------------------------------------------------
  // GPS
  // ---------------------------------------------------------------------------

  async function captureLocation() {
    try {
      const loc = await getGeoLocation();
      setCapturedLocation(loc);
      setUseLocation(true);
      toast("success", `Location captured (${loc.lat.toFixed(3)}, ${loc.lng.toFixed(3)})`);
    } catch (err) {
      setError("Location unavailable: " + (err instanceof Error ? err.message : String(err)));
    }
  }

  // ---------------------------------------------------------------------------
  // Run
  // ---------------------------------------------------------------------------

  async function handleRun() {
    setError(null);
    if (candidates.length === 0) {
      setError("No eligible candidates to rank.");
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setBusy(true);
    try {
      const response = await callRankService({
        mode,
        candidates,
        endpointUrl: ENDPOINT,
        signal: ctrl.signal,
        userContext,
        currentLocation: effectiveLocation,
      });
      setResult(response);
      setSelectedIds(new Set());
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ---------------------------------------------------------------------------
  // Add to canvass queue
  // ---------------------------------------------------------------------------

  // BUSINESS RULE: Parks stops in Canvass queue — does NOT auto-route today.
  // See memory: project_ai_queue_routing_decision.md. User works out of queue.
  function addToQueue() {
    if (selectedIds.size === 0) return;

    const existingFromDbIds = new Set(canvassStops.map((s) => s.fromDbId).filter(Boolean));
    const idsToAdd: string[] = [];
    for (const id of selectedIds) {
      if (!existingFromDbIds.has(id)) idsToAdd.push(id);
    }

    const skipped = selectedIds.size - idsToAdd.length;

    if (idsToAdd.length > 0) {
      const today = localTodayStr();
      dispatch({ type: "DB_TO_CANVASS", ids: idsToAdd, date: today });
    }

    if (idsToAdd.length === 0) {
      toast("warning", `Nothing added — all ${skipped} selected already in Canvass queue.`);
    } else if (skipped > 0) {
      toast("success", `Added ${idsToAdd.length} to Canvass queue (${skipped} already present).`);
    } else {
      toast("success", `Added ${idsToAdd.length} to Canvass queue.`);
    }

    setSelectedIds(new Set());
  }

  // ---------------------------------------------------------------------------
  // AI-seed tag
  // ---------------------------------------------------------------------------

  // BUSINESS RULE: AI *bias*, not routing override. Tags selected records via
  // metadata.grp='ai-seed' so they surface visibly in filtered views; the geo
  // auto-plan is not modified.
  //
  // metadata lives in the DB row (DbRecordRow.metadata JSONB) but NOT in the
  // DbRecord app type (it would bloat the in-memory state and isn't rendered
  // anywhere except this panel's badge). We patch Supabase directly.
  async function seedSelected() {
    if (selectedIds.size === 0) return;
    const client = getSupabase();
    const ids = Array.from(selectedIds);

    if (client) {
      // Fetch current metadata for each record to merge (not replace)
      const { data: rows, error: fetchErr } = await client
        .from("db_records")
        .select("id, metadata")
        .in("id", ids);

      if (fetchErr) {
        toast("error", "Failed to tag as AI-seed: " + fetchErr.message);
        return;
      }

      const updates = (rows ?? []).map((row: { id: string; metadata: Record<string, unknown> | null }) => ({
        id: row.id,
        metadata: { ...(row.metadata ?? {}), grp: "ai-seed" },
      }));

      const { error: upsertErr } = await client.from("db_records").upsert(updates);
      if (upsertErr) {
        toast("error", "Failed to tag as AI-seed: " + upsertErr.message);
        return;
      }
    }

    toast("success", `Tagged ${ids.length} record${ids.length > 1 ? "s" : ""} as AI-seed.`);
    setSelectedIds(new Set());
  }

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  const shortlist: RankShortlistEntry[] = result
    ? ((result as { shortlist?: RankShortlistEntry[]; highlights?: RankShortlistEntry[] }).shortlist ??
      (result as { shortlist?: RankShortlistEntry[]; highlights?: RankShortlistEntry[] }).highlights ??
      [])
    : [];
  const brief = (result as { brief?: string } | null)?.brief ?? "";

  return (
    <div className="mb-3 rounded-lg border border-line bg-sunk p-3">
      {/* Header row */}
      <div className="flex flex-wrap items-center gap-2">
        <Bot size={15} className="text-accent-fg shrink-0" />
        <span className="text-[13px] font-semibold text-fg">AI Prioritization</span>
        <span className="text-[11px] text-fg-subtle">{candidates.length} candidates</span>

        <button
          type="button"
          onClick={() => setShowContext((v) => !v)}
          className="flex items-center gap-0.5 text-[11px] text-accent-fg hover:text-accent-fg"
        >
          {showContext ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          Context
        </button>

        {result && (
          <button
            type="button"
            onClick={() => { setResult(null); setSelectedIds(new Set()); }}
            className="text-[11px] text-fg-subtle hover:text-fg-2"
          >
            Clear
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          {/* Mode selector — radio pills, NOT action buttons (feedback_ai_panel_mode_toggle.md) */}
          <ModeSelector mode={mode} onChange={setMode} disabled={busy} />

          {busy ? (
            <button
              type="button"
              onClick={handleCancel}
              className="rounded px-3 py-1 text-[12px] font-medium bg-hover text-fg-2 hover:bg-hover"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              disabled={candidates.length === 0}
              className="rounded px-3 py-1 text-[12px] font-medium bg-accent text-accent-on hover:bg-accent-strong disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {mode === "brief" ? "Brief me" : "Prioritize"}
            </button>
          )}
        </div>
      </div>

      {/* Context panel */}
      {showContext && (
        <div className="mt-2 flex flex-col gap-2">
          <textarea
            value={userContext}
            onChange={(e) => setUserContext(e.target.value)}
            placeholder="Optional context — e.g. 'I have 2 hours near downtown, focus on follow-ups.'"
            rows={2}
            maxLength={1000}
            className="w-full resize-y rounded border border-line bg-sunk px-2 py-1.5 text-[12px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-fg-muted">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={useLocation}
                onChange={(e) => {
                  if (e.target.checked && !capturedLocation) {
                    void captureLocation();
                  } else {
                    setUseLocation(e.target.checked);
                  }
                }}
                className="rounded"
              />
              Use my current location
            </label>

            {useLocation && (
              <>
                <label className="flex items-center gap-1">
                  within
                  <select
                    value={radiusMiles}
                    onChange={(e) => setRadiusMiles(Number(e.target.value))}
                    className="ml-1 rounded border border-line bg-sunk px-1.5 py-0.5 text-[11px] text-fg"
                  >
                    <option value={2}>2 mi</option>
                    <option value={5}>5 mi</option>
                    <option value={10}>10 mi</option>
                    <option value={25}>25 mi</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => void captureLocation()}
                  className="text-accent-fg hover:text-accent-fg"
                >
                  <MapPin size={11} className="inline mr-0.5" />
                  {capturedLocation ? "Refresh GPS" : "Get GPS"}
                </button>

                {capturedLocation && (
                  <span className="text-fg-subtle">
                    @ {capturedLocation.lat.toFixed(3)}, {capturedLocation.lng.toFixed(3)}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Status messages */}
      {busy && (
        <div className="mt-2 text-[12px] text-fg-muted animate-pulse">
          {mode === "brief" ? "Thinking…" : "Ranking…"}
        </div>
      )}
      {error && (
        <div className="mt-2 text-[12px] text-danger-fg rounded bg-danger-soft px-2 py-1.5">{error}</div>
      )}

      {/* Brief mode output */}
      {result && result.mode === "brief" && brief && (
        <pre className="mt-3 text-[12px] text-fg whitespace-pre-wrap font-sans leading-relaxed">
          {brief}
        </pre>
      )}

      {/* Rank mode shortlist */}
      {shortlist.length > 0 && (
        <div className="mt-3 flex flex-col gap-1">
          {shortlist.map((entry) => {
            const r = recordsById.get(entry.id);
            if (!r) return null;
            const selected = selectedIds.has(entry.id);
            const pc = PRIORITY_CONFIG[r.priority] ?? PRIORITY_CONFIG.cold;
            return (
              <label
                key={entry.id}
                className={`flex items-start gap-2 rounded-md px-2 py-1.5 cursor-pointer transition-colors ${
                  selected ? "bg-accent-soft" : "hover:bg-sunk"
                }`}
              >
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => toggleSelect(entry.id)}
                  className="mt-0.5 rounded"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium text-fg truncate">{r.businessName}</div>
                  <div className="text-[11px] text-fg-muted">{entry.reason}</div>
                </div>
                <span className={`shrink-0 text-[11px] font-medium ${pc.colorClass}`}>
                  {pc.icon && <span>{pc.icon} </span>}
                  {pc.label} {r.score}
                </span>
              </label>
            );
          })}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={addToQueue}
              disabled={selectedIds.size === 0}
              className="rounded px-3 py-1 text-[12px] font-medium bg-accent text-accent-on hover:bg-accent-strong disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Add {selectedIds.size > 0 ? selectedIds.size : ""} to Canvass queue
            </button>
            <button
              type="button"
              onClick={() => void seedSelected()}
              disabled={selectedIds.size === 0}
              className="rounded px-3 py-1 text-[12px] font-medium border border-line text-fg-2 hover:bg-raised disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Mark as AI-seed
            </button>
            <span className="text-[11px] text-fg-subtle">
              Queue = parked for canvassing. AI-seed = bias tag only.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mode selector
// ---------------------------------------------------------------------------

interface ModeSelectorProps {
  mode: AiMode;
  onChange: (mode: AiMode) => void;
  disabled: boolean;
}

/** Radio-style selector. Changing mode does NOT fire a request (per feedback). */
function ModeSelector({ mode, onChange, disabled }: ModeSelectorProps) {
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="AI mode">
      <span className="text-[10px] text-fg-subtle mr-0.5">Mode:</span>
      {(["rank", "brief"] as AiMode[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          disabled={disabled}
          onClick={() => onChange(m)}
          className={`rounded px-2.5 py-0.5 text-[11px] border transition-colors disabled:opacity-50 ${
            mode === m
              ? "bg-accent border-accent text-accent-on"
              : "border-line bg-transparent text-fg-muted hover:text-fg hover:border-line-strong"
          }`}
        >
          {m === "rank" ? "Shortlist" : "Briefing"}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Internal: geolocation promise wrapper
// ---------------------------------------------------------------------------

function getGeoLocation(): Promise<GeoPoint> {
  return new Promise<GeoPoint>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation unavailable in this environment"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (err) => reject(err),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

// ---------------------------------------------------------------------------
// Helper type guard for candidate entries (used in tests)
// ---------------------------------------------------------------------------

export type { CandidateEntry };
