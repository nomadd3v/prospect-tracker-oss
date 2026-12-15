// Process Transcript — paste a field-visit voice transcript, extract CRM fields
// via /api/extract, fuzzy-match to a canvass stop client-side, and apply with a
// review-before-write confirm.
//
// Routing (per the in-session decision):
//   - high-confidence match to an existing stop → append a visit note + update
//     changed fields (stays a stop); "Convert to Lead" offered as a secondary.
//   - no/low-confidence match → manual picker, or "It's a new business" →
//     pre-filled Convert-to-Lead modal (ADD_LEAD).

import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { X, Mic, Loader2, ArrowRight, Save, Building2, MapPin, Clock, Navigation } from "lucide-react";
import { extractTranscript, AskApiError } from "../lib/askApi";
import { logUsage } from "../lib/usageLog";
import { matchStop, MATCH_CONFIDENCE_THRESHOLD } from "../lib/transcriptMatch";
import { dwellCandidates, type DwellCandidate, type TrackPt } from "../lib/locationMatch";
import { fixCandidates, rawExtraction } from "../lib/voiceMemos";
import { locateAt } from "../lib/trackLocate";
import { lookupNearby, chooseNearby, lookupPlace, type PlaceCandidate } from "../lib/placeLookup";
import { VISIT_STATUSES, addStopCollision, defaultVisitStatus, pickPlaceByName, placeFill, resolvePlacePick } from "../lib/visitApply";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import { useBackHandler } from "../hooks/useBackHandler";
import { generateId } from "../lib/uuid";
import { localTodayStr, localDateStr } from "../lib/date";
import { db } from "../lib/supabase";
import ConvertModal, { type ConvertPrefill } from "./ConvertModal";
import PlaceSearch from "./PlaceSearch";
import type { CanvassStop, CanvassNote, CanvassStatus, TranscriptExtraction, ExtractedFieldKey } from "../types/prospect";
import { CANVASS_STATUS_LABELS } from "../types/prospect";
import type { GeoFix } from "../lib/fieldMedia";

const TODAY = localTodayStr();

/** Format an ISO timestamp as a short local clock label, e.g. "10:32a". */
function clockLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h >= 12 ? "p" : "a"}`;
}
const MAX_TRANSCRIPT_LENGTH = 20_000;

type Phase = "input" | "loading" | "review";

/** Build the prefill an upstream transcript hands to ConvertModal. */
function toPrefill(ex: TranscriptExtraction): ConvertPrefill {
  return {
    contact: ex.fields.contact || undefined,
    fixes: ex.fields.fixes?.length ? ex.fields.fixes.slice(0, 3) : undefined,
    priority: ex.fields.priority || undefined,
    followUpDate: ex.fields.followUpDate || undefined,
    notes: ex.summary || undefined,
  };
}

/** A transient stop synthesized from an extraction (+ optional GPS-located place), for the new-business modal. */
function synthStop(ex: TranscriptExtraction, place?: PlaceCandidate | null): CanvassStop {
  const now = new Date().toISOString();
  return {
    id: generateId(),
    name: ex.business.name || place?.name || "",
    address: place?.street || ex.fields.address || "",
    city: place?.city || ex.business.city,
    state: place?.state ?? "",
    zip: place?.zip ?? "",
    phone: ex.fields.phone || place?.phone || "",
    email: ex.fields.email,
    website: place?.website || ex.fields.website || "",
    lat: place?.lat,
    lng: place?.lng,
    status: "not_visited",
    date: TODAY,
    priority: 0,
    notes: "",
    notesLog: [],
    history: [],
    followUpDate: ex.fields.followUpDate,
    fromDbId: "",
    convertedLeadId: "",
    createdAt: now,
    updatedAt: now,
  };
}

/** Composed free-text visit note: contact + interest read + summary.
 * `include` gates each piece on the review sheet's Accept toggle for that
 * field -- a rejected field is simply left out of the note (it may still
 * land in a separate "Unverified from voice memo" note; see handleSaveToStop
 * / handleAddNewStop). Defaults to "everything in" so every other caller
 * (Plaud Inbox apply, etc.) keeps its original unconditional behavior. */
function visitNoteText(
  ex: TranscriptExtraction,
  audioAttached = false,
  include: { contact: boolean; priority: boolean; summary: boolean } = { contact: true, priority: true, summary: true },
): string {
  const parts: string[] = [];
  if (audioAttached) parts.push("🔊 Voice memo audio attached");
  if (include.contact && ex.fields.contact) parts.push(`Contact: ${ex.fields.contact}`);
  if (include.priority && ex.fields.priority) parts.push(`Interest: ${ex.fields.priority}`);
  if (include.summary && ex.summary) parts.push(ex.summary);
  if (ex.fields.problems?.length) parts.push(`Problems: ${ex.fields.problems.slice(0, 3).join("; ")}`);
  if (ex.fields.fixes?.length) parts.push(`Fixes offered: ${ex.fields.fixes.slice(0, 3).join("; ")}`);
  return `🎙 Visit transcript\n${parts.join("\n")}`.trim();
}

interface FieldDiff {
  key: ExtractedFieldKey;
  label: string;
  from: string;
  to: string;
}

/** Fields the extraction can write back onto an existing CanvassStop. Each
 * diff carries the ExtractedFieldKey the review sheet's Accept toggles use
 * to gate whether handleSaveToStop actually applies it. */
function stopDiffs(ex: TranscriptExtraction, stop: CanvassStop): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const add = (key: ExtractedFieldKey, label: string, current: string, next: string) => {
    if (next && next !== current) diffs.push({ key, label, from: current || "—", to: next });
  };
  add("decisionMaker", "Decision Maker", stop.decisionMaker ?? "", ex.fields.decisionMaker ?? "");
  add("followUpDate", "Follow-up", stop.followUpDate, ex.fields.followUpDate);
  // Only fill phone/email when the stop has none — never clobber existing contact info.
  if (!stop.phone) add("phone", "Phone", "", ex.fields.phone);
  if (!stop.email) add("email", "Email", "", ex.fields.email);
  return diffs;
}

/** Review-sheet row labels, in the order the field-capture-ship brief lists
 * them (status is rendered separately -- it already has its own dropdown). */
const REVIEW_FIELD_LABELS: Record<Exclude<ExtractedFieldKey, "proposedStatus">, string> = {
  contact: "Contact",
  phone: "Phone",
  email: "Email",
  decisionMaker: "Decision Maker",
  priority: "Interest",
  followUpDate: "Follow-up",
  summary: "Summary",
};

/** A field is "unsure" when it's blank, the extractor flagged it as a shaky
 * read, or the proposed value conflicts with a non-blank existing stop
 * value (no stop, or the stop has nothing there yet -> no conflict). */
function isUnsureField(
  key: ExtractedFieldKey,
  value: string,
  ex: TranscriptExtraction,
  stop: CanvassStop | null,
): boolean {
  if (!value.trim()) return true;
  if (ex.unsure?.includes(key)) return true;
  if (!stop) return false;
  const existing: Partial<Record<ExtractedFieldKey, string>> = {
    phone: stop.phone,
    email: stop.email,
    decisionMaker: stop.decisionMaker ?? "",
    followUpDate: stop.followUpDate,
  };
  const prior = existing[key];
  return !!prior && prior !== value;
}

/** Provenance for a draft fed from outside the paste flow (a Plaud recording or an in-app voice memo). */
export interface TranscriptProvenance {
  recordingName?: string;
  /** Recording start (UTC ISO-8601). Pins the stop the rep was parked at. */
  recordedAt?: string;
  /** "plaud" (default) or an in-app "memo" — only changes labels. */
  source?: "plaud" | "memo";
  /**
   * GPS fix taken by the phone at recording start (in-app voice memos). Preferred
   * over a trail lookup: it exists even when background tracking had a gap.
   */
  fix?: GeoFix | null;
}

/** Where an applied draft landed — lets a host link media to the stop/lead. */
export interface AppliedTarget {
  stopId?: string;
  leadId?: string;
}

/** Turns a transcript or note into a reviewed stop/lead update; nothing is written before the rep confirms. */
export default function TranscriptPanel({
  onClose,
  initialExtraction,
  provenance,
  onResolved,
  onSkip,
  initialTranscript,
  onApplied,
}: {
  onClose: () => void;
  /** When set, the panel opens straight at the review phase on this extraction
   *  (skips paste + the /api/extract call) — used by the Plaud Inbox. */
  initialExtraction?: TranscriptExtraction;
  provenance?: TranscriptProvenance;
  /** Called after a draft is written/routed (instead of onClose) so a queue can advance. */
  onResolved?: () => void;
  /** When set, shows a Skip control that dismisses this draft without writing. */
  onSkip?: () => void;
  /** When set, the transcript is pre-filled and extraction starts on open
   *  (in-app voice memos transcribed on the server). */
  initialTranscript?: string;
  /** Called with the stop/lead an apply wrote to, before onResolved/onClose. */
  onApplied?: (target: AppliedTarget) => void;
}) {
  const { canvassStops, dbRecords = [], dispatch } = useProspects();
  const { toast } = useToast();
  const abortRef = useRef<AbortController | null>(null);

  const [phase, setPhase] = useState<Phase>(initialExtraction ? "review" : "input");
  const [draft, setDraft] = useState((initialTranscript ?? "").slice(0, MAX_TRANSCRIPT_LENGTH));
  const [extraction, setExtraction] = useState<TranscriptExtraction | null>(initialExtraction ?? null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [autoMatched, setAutoMatched] = useState(false);
  // The place the rep picked in the review pane's search (Google hit or a
  // database row): fills a new stop, or empty fields on the chosen stop.
  const [pickedPlace, setPickedPlace] = useState<{ place: PlaceCandidate; dbId: string } | null>(null);
  const [showConvert, setShowConvert] = useState(false);
  // Visit outcome the apply writes (status + history). null = the default for the target.
  const [visitStatusPick, setVisitStatusPick] = useState<CanvassStatus | null>(null);
  const [adding, setAdding] = useState(false);
  const [trail, setTrail] = useState<TrackPt[]>([]);
  // Zero-typing prefill: the business the GPS trail says the rep was parked at
  // when the recording started. null = nothing convincing / dismissed via "Not it".
  const [gpsPlace, setGpsPlace] = useState<PlaceCandidate | null>(null);
  const [gpsDismissed, setGpsDismissed] = useState(false);
  // Voice-review sheet: explicit Accept/Reject the rep made on a field, keyed
  // by ExtractedFieldKey. A field with no entry here falls back to the
  // default (accepted when the extractor returned a non-blank value).
  // Reset to {} whenever a new extraction lands (see the 3 setExtraction
  // call sites below).
  const [acceptedOverrides, setAcceptedOverrides] = useState<Partial<Record<ExtractedFieldKey, boolean>>>({});

  useBackHandler(() => { onClose(); return true; });

  // Match against all known stops (a visit may target any stop, not just today's).
  const stops = canvassStops;

  // The visit's day: the recording's local date for a Plaud draft, else today.
  const recordedAt = provenance?.recordedAt;
  const visitDay = recordedAt ? localDateStr(new Date(recordedAt)) : TODAY;

  // Load that day's GPS trail so the no-match branch can offer the stops the rep
  // parked at. Degrades to the name picker when tracking was off.
  useEffect(() => {
    let cancelled = false;
    db.locationTracks.fetchByDate(visitDay)
      .then((pts) => { if (!cancelled) setTrail(pts); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [visitDay]);

  // The phone's own fix at recording start (voice memos) — a zero-length dwell
  // at recordedAt, so the nearest stop is flagged "recorded here" exactly like a
  // trail dwell that spans a Plaud start_at. Trail dwells follow, deduped.
  const fix = provenance?.fix ?? null;
  const dwellCands: DwellCandidate<CanvassStop>[] = useMemo(() => {
    const fromFix = fixCandidates(fix, recordedAt, stops);
    const fromTrail = trail.length > 0 ? dwellCandidates(trail, stops, { recordedAt }) : [];
    const seen = new Set(fromFix.map((c) => c.stop.id));
    return [...fromFix, ...fromTrail.filter((c) => !seen.has(c.stop.id))];
  }, [fix, trail, stops, recordedAt]);

  // GPS → place prefill for the no-match branch of a timestamped (Plaud) draft:
  // locate the rep at recordedAt on that day's trail, ask the place provider
  // what's there, and keep the top hit only when it convincingly matches.
  const extractedName = extraction?.business.name ?? "";
  useEffect(() => {
    if (!recordedAt || selectedStopId || gpsDismissed || phase !== "review") return;
    const at = fix ?? (trail.length > 0 ? locateAt(trail, new Date(recordedAt)) : null);
    if (!at) return;
    const ctrl = new AbortController();
    lookupNearby(at.lat, at.lng, { hintName: extractedName || undefined, signal: ctrl.signal })
      .then((cands) => { if (!ctrl.signal.aborted) setGpsPlace(chooseNearby(cands)); })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [recordedAt, selectedStopId, gpsDismissed, phase, trail, extractedName, fix]);

  const gpsPrefill = gpsDismissed ? null : gpsPlace;

  // Advance the host (queue) when a draft is resolved; otherwise just close.
  const done = onResolved ?? onClose;

  // Injected-extraction path (Plaud Inbox): run the same auto-match handleExtract
  // does, once on mount. Guarded on initialExtraction so the paste flow is untouched.
  useEffect(() => {
    if (!initialExtraction) return;
    const match = matchStop(initialExtraction.business, stops);
    const confident = match !== null && match.confidence >= MATCH_CONFIDENCE_THRESHOLD;
    setSelectedStopId(confident ? match.stop.id : null);
    setAutoMatched(confident);
    setAcceptedOverrides({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runExtract = useCallback(async (text: string) => {
    const transcript = text.trim();
    if (!transcript) return;
    setPhase("loading");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const ex = await extractTranscript(transcript, { signal: controller.signal });
      const match = matchStop(ex.business, stops);
      const confident = match !== null && match.confidence >= MATCH_CONFIDENCE_THRESHOLD;
      setExtraction(ex);
      setSelectedStopId(confident ? match.stop.id : null);
      setAutoMatched(confident);
      setAcceptedOverrides({});
      setPhase("review");
      logUsage("action", "transcript_extract", { matched: confident });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setPhase("input");
        return;
      }
      if (err instanceof AskApiError) {
        toast(
          "error",
          err.code === "RATE_LIMIT"
            ? "AI is busy — try again in 30 seconds"
            : "AI quota exhausted — check Anthropic account",
        );
      } else {
        toast("error", err instanceof Error ? err.message : "Extraction failed");
      }
      setPhase("input");
    }
  }, [stops, toast]);

  const handleExtract = useCallback(() => runExtract(draft), [runExtract, draft]);

  // Pre-filled transcript (voice memo): extract once on open. The rep still
  // reviews everything before a write; on failure they land on the editable text.
  useEffect(() => {
    if (initialTranscript && !initialExtraction) void runExtract(initialTranscript);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isMemo = provenance?.source === "memo";

  const selectedStop = useMemo(
    () => stops.find((s) => s.id === selectedStopId) ?? null,
    [stops, selectedStopId],
  );

  // --- Place search picks ---------------------------------------------------

  function chooseStop(id: string) {
    setSelectedStopId(id);
    setAutoMatched(false);
    setPickedPlace(null);
  }

  /** A Google/database pick: the record it already is, else a linked new stop. */
  function pickPlace(place: PlaceCandidate) {
    const dbId = place.placeId && dbRecords.some((r) => r.id === place.placeId) ? place.placeId : "";
    const target = resolvePlacePick(place, stops, dbRecords);
    if (target.kind === "stop") {
      setSelectedStopId(target.stop.id);
      setAutoMatched(false);
      toast("info", `Already a stop: ${target.stop.name} — linked`);
    }
    setPickedPlace({ place, dbId });
  }

  // --- Review-sheet accept/unsure -------------------------------------------

  /** True when the rep explicitly toggled this field, else the default:
   * accepted when the extractor returned a non-blank value. */
  function isAccepted(key: ExtractedFieldKey, value: string): boolean {
    return acceptedOverrides[key] ?? value.trim() !== "";
  }

  /** The status that will actually be applied: the rep's manual dropdown
   * pick always wins; else the extractor's proposedStatus when accepted;
   * else the stop's usual default. Shared by the select's displayed value
   * and both apply paths so they can never disagree. */
  function effectiveStatus(current?: CanvassStatus): CanvassStatus {
    if (visitStatusPick) return visitStatusPick;
    if (extraction?.proposedStatus && isAccepted("proposedStatus", extraction.proposedStatus)) {
      return extraction.proposedStatus as CanvassStatus;
    }
    return defaultVisitStatus(current);
  }

  /** Fields the rep left unaccepted that still carry a non-blank, flagged
   * value -- nothing is lost blank, so only these need a note. Returns
   * "label: value" strings for the "Unverified from voice memo" note. */
  function unverifiedEntries(
    ex: TranscriptExtraction,
    stop: CanvassStop | null,
    extra: { key: ExtractedFieldKey; label: string; value: string }[],
  ): string[] {
    const out: string[] = [];
    for (const { key, label, value } of extra) {
      if (!value.trim()) continue;
      if (isAccepted(key, value)) continue;
      if (!isUnsureField(key, value, ex, stop)) continue;
      out.push(`${label}: ${value}`);
    }
    return out;
  }

  // --- Apply actions -------------------------------------------------------

  function handleSaveToStop() {
    if (!extraction || !selectedStop) return;
    const contactVal = extraction.fields.contact;
    const priorityVal = extraction.fields.priority;
    const summaryVal = extraction.summary;
    const include = {
      contact: isAccepted("contact", contactVal),
      priority: isAccepted("priority", priorityVal),
      summary: isAccepted("summary", summaryVal),
    };
    const note: CanvassNote = {
      id: generateId(),
      text: visitNoteText(extraction, isMemo, include),
      timestamp: new Date().toISOString(),
    };
    const notesLog = [...selectedStop.notesLog, note];

    const updates: Partial<CanvassStop> = pickedPlace ? placeFill(selectedStop, pickedPlace.place, pickedPlace.dbId) : {};
    const unverified = unverifiedEntries(extraction, selectedStop, [
      { key: "contact", label: "Contact", value: contactVal },
      { key: "priority", label: "Interest", value: priorityVal },
      { key: "summary", label: "Summary", value: summaryVal },
    ]);
    for (const d of stopDiffs(extraction, selectedStop)) {
      if (isAccepted(d.key, d.to)) {
        if (d.key === "decisionMaker") updates.decisionMaker = d.to;
        if (d.key === "followUpDate") updates.followUpDate = d.to;
        if (d.key === "phone") updates.phone = d.to;
        if (d.key === "email") updates.email = d.to;
      } else if (isUnsureField(d.key, d.to, extraction, selectedStop)) {
        unverified.push(`${d.label}: ${d.to}`);
      }
    }
    if (unverified.length > 0) {
      notesLog.push({
        id: generateId(),
        text: `Unverified from voice memo: ${unverified.join("; ")}`,
        timestamp: new Date().toISOString(),
      });
    }
    updates.notesLog = notesLog;

    dispatch({ type: "UPDATE_STOP", id: selectedStop.id, updates });
    const status = effectiveStatus(selectedStop.status);
    if (status !== selectedStop.status) {
      dispatch({ type: "UPDATE_STOP_STATUS", id: selectedStop.id, status });
    }
    toast("success", `Visit logged for ${selectedStop.name}`);
    onApplied?.({ stopId: selectedStop.id });
    done();
  }

  function handleConvertExisting(data: Record<string, unknown>) {
    if (!selectedStop) return;
    dispatch({ type: "CONVERT_STOP_TO_LEAD", stopId: selectedStop.id, lead: data as never });
    toast("success", `${selectedStop.name} converted to lead`);
    onApplied?.({ stopId: selectedStop.id });
    done();
  }

  function handleAddNewLead(data: Record<string, unknown>) {
    const leadId = generateId();
    dispatch({ type: "ADD_LEAD", lead: data as never, id: leadId });
    toast("success", `${(data.name as string) || "New business"} added as lead`);
    onApplied?.({ leadId });
    done();
  }

  // Record a brand-new business as a canvass stop (not lead-worthy yet) — popped
  // in, want it on the list with the visit logged. The extracted summary goes in
  // the stop's notes; follow-up/contact info are carried where they fit.
  // Record a brand-new business as a canvass stop (not lead-worthy yet) — popped
  // in, want it on the list with the visit logged. These used to land bare (no address/phone/GPS, not_visited, empty notes_log).
  // Now: place lookup (GPS prefill, else name+city text search) fills the
  // address/phone/website/coords; the visit outcome sets status + history; the
  // visit goes in notes_log; follow-up carry over.
  async function handleAddNewStop() {
    if (!extraction || adding) return;
    const linked = pickedPlace?.place ?? null;
    const name = (linked?.name || extraction.business.name || gpsPrefill?.name || "").trim();
    if (!name) {
      toast("warning", "No business name detected — search for the business above");
      return;
    }
    const dup = stops.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (dup) {
      setSelectedStopId(dup.id);
      setAutoMatched(false);
      toast("warning", `"${dup.name}" is already a stop (${dup.date}) — review and Save to stop`);
      return;
    }

    // Review-sheet accept state -- no existing stop to diff against here, so
    // every rejected-but-non-blank, flagged field is a candidate for the
    // "Unverified from voice memo" note (nothing to lose silently).
    const contactVal = extraction.fields.contact;
    const priorityVal = extraction.fields.priority;
    const summaryVal = extraction.summary;
    const phoneVal = extraction.fields.phone;
    const emailVal = extraction.fields.email;
    const decisionMakerVal = extraction.fields.decisionMaker ?? "";
    const followUpVal = extraction.fields.followUpDate;
    const include = {
      contact: isAccepted("contact", contactVal),
      priority: isAccepted("priority", priorityVal),
      summary: isAccepted("summary", summaryVal),
    };
    const phoneAccepted = isAccepted("phone", phoneVal);
    const emailAccepted = isAccepted("email", emailVal);
    const decisionMakerAccepted = isAccepted("decisionMaker", decisionMakerVal);
    const followUpAccepted = isAccepted("followUpDate", followUpVal);
    const unverified = unverifiedEntries(extraction, null, [
      { key: "contact", label: "Contact", value: contactVal },
      { key: "priority", label: "Interest", value: priorityVal },
      { key: "summary", label: "Summary", value: summaryVal },
      { key: "phone", label: "Phone", value: phoneVal },
      { key: "email", label: "Email", value: emailVal },
      { key: "decisionMaker", label: "Decision Maker", value: decisionMakerVal },
      { key: "followUpDate", label: "Follow-up", value: followUpVal },
    ]);

    setAdding(true);
    let place: PlaceCandidate | null = linked ?? gpsPrefill;
    if (!place) {
      const q = [name, extraction.business.city].filter(Boolean).join(" ");
      place = await lookupPlace(q, { limit: 5 }).then((c) => pickPlaceByName(name, c)).catch(() => null);
    }
    setAdding(false);
    // ADD_STOP silently skips a same-day stop within 50 ft; catch it first and
    // send the visit to that stop instead of writing to a ghost id.
    const clash = addStopCollision(stops, TODAY, place?.lat, place?.lng);
    if (clash) {
      setSelectedStopId(clash.id);
      setAutoMatched(false);
      toast("warning", `"${clash.name}" is already on today's list at this spot — review and Save to stop`);
      return;
    }
    const stopId = generateId();
    dispatch({
      type: "ADD_STOP",
      id: stopId,
      stop: {
        name,
        address: place?.street || extraction.fields.address || "",
        city: place?.city || extraction.business.city,
        state: place?.state ?? "",
        zip: place?.zip ?? "",
        phone: phoneAccepted ? (phoneVal || place?.phone || "") : (place?.phone || ""),
        email: emailAccepted ? emailVal : "",
        website: place?.website || extraction.fields.website || "",
        status: "not_visited",
        date: TODAY,
        priority: 999,
        notes: "",
        followUpDate: followUpAccepted ? followUpVal : "",
        fromDbId: linked ? (pickedPlace?.dbId ?? "") : "",
        placeId: place?.source === "google" ? (place.placeId ?? "") : "",
        lat: place?.lat,
        lng: place?.lng,
        decisionMaker: decisionMakerAccepted ? (decisionMakerVal || undefined) : undefined,
      },
    });
    dispatch({ type: "UPDATE_STOP_STATUS", id: stopId, status: effectiveStatus() });
    dispatch({ type: "ADD_STOP_NOTE", stopId, text: visitNoteText(extraction, isMemo, include) });
    if (unverified.length > 0) {
      dispatch({
        type: "ADD_STOP_NOTE",
        stopId,
        text: `Unverified from voice memo: ${unverified.join("; ")}`,
      });
    }
    toast("success", place?.street
      ? `${name} added to today's stops (${place.street})`
      : `${name} added to today's stops — no address found, edit to add one`);
    onApplied?.({ stopId });
    done();
  }

  // --- ConvertModal (existing-stop secondary, or new business) -------------

  if (showConvert && extraction) {
    const isExisting = selectedStop !== null;
    return (
      <ConvertModal
        stop={isExisting ? selectedStop
          : pickedPlace ? { ...synthStop(extraction, pickedPlace.place), name: pickedPlace.place.name, fromDbId: pickedPlace.dbId }
          : synthStop(extraction, gpsPrefill)}
        title={isExisting ? "Convert to Lead" : "New Lead from Transcript"}
        prefill={toPrefill(extraction)}
        onClose={() => setShowConvert(false)}
        onConvert={isExisting ? handleConvertExisting : handleAddNewLead}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
      <div className="bg-surface border border-line w-full max-h-full sm:max-w-lg sm:max-h-[88vh] sm:rounded-xl overflow-y-auto p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
              <Mic size={18} className="text-accent-fg" />{" "}
              {isMemo ? "Review voice memo" : provenance ? "Review Plaud visit" : "Process Transcript"}
            </h3>
            {provenance?.recordingName && (
              <p className="mt-0.5 text-xs text-fg-subtle truncate max-w-[18rem]">{provenance.recordingName}</p>
            )}
          </div>
          <div className="flex items-center gap-3">
            {onSkip && (
              <button onClick={onSkip} className="text-xs text-fg-subtle hover:text-fg-2">
                Skip
              </button>
            )}
            <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
              <X size={18} />
            </button>
          </div>
        </div>

        {phase === "input" && (
          <div className="space-y-3">
            <p className="text-xs text-fg-subtle">
              Paste a recorded visit. Tip: open each recording with a spoken slate —
              "<span className="text-fg-muted">Sunrise Cantina, Riverton</span>" — so it matches the right stop.
            </p>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, MAX_TRANSCRIPT_LENGTH))}
              rows={10}
              placeholder="Paste transcript here…"
              className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle resize-y"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-fg-subtle">{draft.length}/{MAX_TRANSCRIPT_LENGTH}</span>
              <div className="flex items-center gap-2">
              {isMemo && (
                <button
                  onClick={() => {
                    // AI down / quota out: still file the memo — the rep picks the stop
                    // (GPS "recorded here" candidates included) and the transcript is the note.
                    setExtraction(rawExtraction(draft));
                    setSelectedStopId(null);
                    setAutoMatched(false);
                    setAcceptedOverrides({});
                    setPhase("review");
                  }}
                  disabled={!draft.trim()}
                  className="px-3 py-2 text-sm text-fg-2 bg-raised rounded-lg disabled:opacity-40"
                >
                  Skip AI
                </button>
              )}
              <button
                onClick={handleExtract}
                disabled={!draft.trim()}
                className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-accent-on bg-accent hover:bg-accent-strong rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Extract <ArrowRight size={15} />
              </button>
              </div>
            </div>
          </div>
        )}

        {phase === "loading" && (
          <div className="flex flex-col items-center justify-center py-12 gap-3 text-fg-muted">
            <Loader2 size={28} className="animate-spin text-accent-fg" />
            <span className="text-sm">Extracting visit details…</span>
          </div>
        )}

        {phase === "review" && extraction && (
          <div className="space-y-4">
            {/* Extracted business + summary */}
            <div className="bg-page border border-line rounded-lg p-3">
              <div className="text-sm font-semibold text-fg-strong">
                {extraction.business.name || "(no business name detected)"}
                {extraction.business.city && (
                  <span className="text-fg-subtle font-normal"> · {extraction.business.city}</span>
                )}
              </div>
              {extraction.summary && (
                <p className="mt-1.5 text-xs text-fg-muted whitespace-pre-wrap">{extraction.summary}</p>
              )}
              {(extraction.fields.website || extraction.fields.address) && (
                <div className="mt-1.5 text-xs text-fg-muted space-y-0.5" data-testid="extract-site-info">
                  {extraction.fields.website && <div>Website: {extraction.fields.website}</div>}
                  {extraction.fields.address && <div>Address: {extraction.fields.address}</div>}
                </div>
              )}
              {!!extraction.fields.problems?.length && (
                <div className="mt-1.5 text-xs text-fg-muted" data-testid="extract-problems">
                  <div className="text-fg-subtle">Problems noted</div>
                  <ul className="list-disc pl-4">
                    {extraction.fields.problems.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}
              {!!extraction.fields.fixes?.length && (
                <div className="mt-1.5 text-xs text-fg-muted" data-testid="extract-fixes">
                  <div className="text-fg-subtle">Fixes offered</div>
                  <ul className="list-disc pl-4">
                    {extraction.fields.fixes.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}
            </div>

            {/* Per-field review: proposed value, Accept toggle, Unsure flag.
                "Save to stop" / "Add as new stop" only apply accepted fields;
                a rejected-but-flagged non-blank value still lands in the
                stop's notesLog as "Unverified from voice memo: …". */}
            <div className="space-y-1.5">
              <div className="text-xs text-fg-subtle">Review before saving</div>
              {(Object.keys(REVIEW_FIELD_LABELS) as Exclude<ExtractedFieldKey, "proposedStatus">[]).map((key) => {
                const value =
                  key === "contact" ? extraction.fields.contact
                  : key === "phone" ? extraction.fields.phone
                  : key === "email" ? extraction.fields.email
                  : key === "decisionMaker" ? (extraction.fields.decisionMaker ?? "")
                  : key === "priority" ? extraction.fields.priority
                  : key === "followUpDate" ? extraction.fields.followUpDate
                  : extraction.summary;
                const existing =
                  !selectedStop ? ""
                  : key === "phone" ? selectedStop.phone
                  : key === "email" ? selectedStop.email
                  : key === "decisionMaker" ? (selectedStop.decisionMaker ?? "")
                  : key === "followUpDate" ? selectedStop.followUpDate
                  : "";
                const accepted = isAccepted(key, value);
                const unsure = isUnsureField(key, value, extraction, selectedStop);
                const showDiff = !!existing && existing !== value;
                return (
                  <div key={key} className="flex items-center gap-2 bg-page border border-line rounded-lg px-3 py-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                        {REVIEW_FIELD_LABELS[key]}
                        {unsure && (
                          <span className="px-1.5 py-0.5 rounded-full bg-warn-soft text-warn-fg text-[10px] font-medium">
                            Unsure
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-fg truncate">
                        {showDiff ? (
                          <>
                            <span className="text-fg-subtle line-through">{existing}</span>{" "}
                            <ArrowRight size={11} className="inline text-fg-subtle" />{" "}
                            <span className="text-ok-fg">{value || "—"}</span>
                          </>
                        ) : (
                          <span className={value ? "" : "text-fg-subtle"}>{value || "(none)"}</span>
                        )}
                      </div>
                    </div>
                    <label className="flex items-center gap-1 text-[10px] text-fg-subtle shrink-0">
                      <input
                        type="checkbox"
                        checked={accepted}
                        data-testid={`accept-${key}`}
                        onChange={(e) =>
                          setAcceptedOverrides((p) => ({ ...p, [key]: e.target.checked }))
                        }
                        className="accent-accent"
                      />
                      Accept
                    </label>
                  </div>
                );
              })}
            </div>

            {/* Visit outcome → status + history on the stop (default Come Back Later).
                Preselects the extractor's proposedStatus when it offered one
                and the rep hasn't rejected it or picked something else. */}
            <label className="flex items-center gap-2 text-xs text-fg-subtle">
              Visit outcome
              {extraction.proposedStatus && isUnsureField("proposedStatus", extraction.proposedStatus, extraction, selectedStop) && (
                <span className="px-1.5 py-0.5 rounded-full bg-warn-soft text-warn-fg text-[10px] font-medium">
                  Unsure
                </span>
              )}
              <select
                value={effectiveStatus(selectedStop?.status)}
                onChange={(e) => setVisitStatusPick(e.target.value as CanvassStatus)}
                className="flex-1 bg-page border border-line rounded-lg px-2 py-1.5 text-sm text-fg"
                data-testid="visit-outcome"
              >
                {[...new Set([...(selectedStop && selectedStop.status !== "not_visited" ? [selectedStop.status] : []), ...VISIT_STATUSES])].map((st) => (
                  <option key={st} value={st}>{CANVASS_STATUS_LABELS[st]}</option>
                ))}
              </select>
              {extraction.proposedStatus && (
                <label className="flex items-center gap-1 text-[10px] text-fg-subtle shrink-0">
                  <input
                    type="checkbox"
                    checked={isAccepted("proposedStatus", extraction.proposedStatus)}
                    onChange={(e) =>
                      setAcceptedOverrides((p) => ({ ...p, proposedStatus: e.target.checked }))
                    }
                    className="accent-accent"
                  />
                  Accept
                </label>
              )}
            </label>

            {/* Target: matched stop or picker */}
            {selectedStop ? (
              <div className="space-y-3">
                <div className="text-xs text-fg-subtle">
                  {autoMatched ? "Matched to existing stop" : "Selected stop"}
                </div>
                <div className="flex items-center justify-between bg-page border border-accent/30 rounded-lg p-3">
                  <div className="text-sm text-fg">
                    {selectedStop.name}
                    <span className="text-fg-subtle"> · {selectedStop.city || "—"}</span>
                  </div>
                  <button
                    onClick={() => { setSelectedStopId(null); setAutoMatched(false); setPickedPlace(null); }}
                    className="text-xs text-fg-subtle hover:text-fg-2"
                  >
                    Change
                  </button>
                </div>

                {/* Bare stop (memo-made, no address/GPS): link it to Google so
                    Save fills the empty fields + the place_id link. */}
                {pickedPlace ? (
                  <PickedChip
                    place={pickedPlace.place}
                    label="Fills empty fields from"
                    onClear={() => setPickedPlace(null)}
                  />
                ) : (!selectedStop.address || selectedStop.lat == null) && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-warn-fg">
                      <MapPin size={12} /> No address on this stop — find it to link + fill:
                    </div>
                    <PlaceSearch
                      key={selectedStop.id}
                      initialQuery={selectedStop.name}
                      city={selectedStop.city}
                      near={fix}
                      stops={stops}
                      dbRecords={dbRecords}
                      showStops={false}
                      onPickStop={() => undefined}
                      onPickPlace={(p) => setPickedPlace({ place: p, dbId: p.placeId && dbRecords.some((r) => r.id === p.placeId) ? p.placeId : "" })}
                    />
                  </div>
                )}

                {/* Field diffs preview */}
                {stopDiffs(extraction, selectedStop).length > 0 && (
                  <div className="space-y-1 text-xs">
                    <div className="text-fg-subtle">Field updates:</div>
                    {stopDiffs(extraction, selectedStop).map((d) => (
                      <div key={d.label} className="flex items-center gap-2 text-fg-muted">
                        <span className="text-fg-subtle w-24 shrink-0">{d.label}</span>
                        <span className="text-fg-subtle line-through truncate max-w-[5rem]">{d.from}</span>
                        <ArrowRight size={11} className="text-fg-subtle shrink-0" />
                        <span className="text-ok-fg truncate">{d.to}</span>
                      </div>
                    ))}
                    <div className="text-[10px] text-fg-subtle pt-0.5">
                      Only fields marked Accept above are saved; rejected-but-flagged values go to notes instead.
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={handleSaveToStop}
                    className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-accent-on bg-accent hover:bg-accent-strong rounded-lg transition-colors"
                  >
                    <Save size={15} /> Save to stop
                  </button>
                  <button
                    onClick={() => setShowConvert(true)}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-ok-fg hover:text-ok-fg bg-ok-soft border border-ok/20 rounded-lg transition-colors"
                  >
                    Convert to Lead <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-xs text-fg-subtle">
                  No confident match. Pick the stop, or create a new business.
                </div>

                {dwellCands.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-xs text-info-fg">
                      <Clock size={12} /> {visitDay === TODAY ? "Stopped today" : "Stopped that day"}
                    </div>
                    {dwellCands.map((c) => (
                      <button
                        key={c.stop.id}
                        onClick={() => chooseStop(c.stop.id)}
                        className={`w-full flex items-center gap-2 text-left px-3 py-2 text-sm text-fg border rounded-lg transition-colors ${
                          c.atRecording
                            ? "bg-info-soft border-info/50 hover:bg-info/20"
                            : "bg-info-soft border-info/20 hover:bg-info/10"
                        }`}
                      >
                        <span className="text-xs text-info-fg tabular-nums shrink-0">{clockLabel(c.startTs)}</span>
                        <span className="flex-1 min-w-0 truncate">
                          {c.stop.name}<span className="text-fg-subtle"> · {c.stop.city || "—"}</span>
                        </span>
                        <span className="text-[10px] text-fg-subtle shrink-0">
                          {c.atRecording ? "recorded here" : `${c.distanceMi} mi`}
                        </span>
                      </button>
                    ))}
                    <div className="text-[10px] text-fg-subtle pt-0.5">or search all stops below</div>
                  </div>
                )}

                <div className="text-xs text-fg-subtle">Find the business (your stops, database, Google):</div>
                <PlaceSearch
                  initialQuery={extraction.business.name}
                  city={extraction.business.city}
                  near={fix}
                  stops={stops}
                  dbRecords={dbRecords}
                  onPickStop={(st) => chooseStop(st.id)}
                  onPickPlace={pickPlace}
                />
                <div className="pt-1 border-t border-line" />
                <div className="text-xs text-fg-subtle">Not on your list? Record it:</div>
                {pickedPlace && (
                  <PickedChip place={pickedPlace.place} label="Linked to" onClear={() => setPickedPlace(null)} />
                )}
                {!pickedPlace && gpsPrefill && (
                  <div className="flex items-center gap-1.5 text-xs text-info-fg bg-info-soft border border-info/20 rounded-lg px-3 py-2">
                    <Navigation size={12} className="shrink-0" />
                    <span className="flex-1 min-w-0 truncate">
                      Located via GPS: <span className="text-fg-strong">{gpsPrefill.name}</span>
                      {gpsPrefill.street && <span className="text-fg-muted">, {gpsPrefill.street}</span>}
                      {gpsPrefill.distanceM !== undefined && (
                        <span className="text-fg-subtle"> ({gpsPrefill.distanceM} m)</span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => { setGpsDismissed(true); setGpsPlace(null); setSelectedStopId(null); setShowConvert(true); }}
                      className="shrink-0 text-fg-subtle hover:text-fg-2 underline-offset-2 hover:underline"
                    >
                      Not it
                    </button>
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => void handleAddNewStop()}
                    disabled={adding}
                    className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-accent-on bg-accent hover:bg-accent-strong rounded-lg transition-colors disabled:opacity-60"
                  >
                    {adding ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} />} Add as new stop
                  </button>
                  <button
                    onClick={() => { setSelectedStopId(null); setShowConvert(true); }}
                    className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-ok-fg hover:text-ok-fg bg-ok-soft border border-ok/20 rounded-lg transition-colors"
                  >
                    <Building2 size={15} /> Create lead instead
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PickedChip({ place, label, onClear }: { place: PlaceCandidate; label: string; onClear: () => void }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-ok-fg bg-ok-soft border border-ok/20 rounded-lg px-3 py-2" data-testid="picked-place">
      <MapPin size={12} className="shrink-0" />
      <span className="flex-1 min-w-0 truncate">
        {label}: <span className="text-fg-strong">{place.name}</span>
        {place.street && <span className="text-fg-muted">, {place.street}</span>}
      </span>
      <button type="button" onClick={onClear} className="shrink-0 text-fg-subtle hover:text-fg-2">Clear</button>
    </div>
  );
}
