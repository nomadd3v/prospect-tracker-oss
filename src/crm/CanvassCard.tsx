/**
 * CanvassCard — compact stop card + full-screen detail sheet for QueuePanel.
 *
 * Architecture:
 *  - Compact inline card: name, date/age, address, status dropdown, badges, hours chip
 *    Tapping the left content area opens the detail sheet.
 *  - Detail sheet (ResponsiveModal): all contact info, notes, history, AI context,
 *    action buttons, edit form when editing=true.
 *
 * Features:
 *  1. Edit mode + Nominatim geocoding
 *  2. History timeline
 *  3. SMS/Text button + auto-log
 *  4. Overdue badge + age label
 *  5. HoursChip (open/close status)
 *  6. Group field inline editor
 *  7. Website + Menu links
 *  8. Destructive-status confirmation dialog
 *  9. DB sync on status change (UPDATE_DB_RECORD)
 * 10. Notes log — view all / show recent / edit inline
 * 11. Email (mailto:) on card
 * 12. Archived state styling
 * 13. Full Edit + Delete buttons
 * 14. Drop Folder button + counter
 */

import { useState } from "react";
import {
  MapPin, Phone, Mail, Globe, ExternalLink, Navigation,
  Edit2, Trash2, MessageSquare, ArrowRight,
  ChevronDown, StickyNote, History, Ban, ChevronRight, PlusCircle,
} from "lucide-react";
import MediaStrip from "./media/MediaStrip";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import { ResponsiveModal } from "../components/ui/ResponsiveModal";
import { useFeatures } from "../hooks/useFeature";
import AiContextSection from "./AiContextSection";
import HoursChip from "./canvass/HoursChip";
import { hoursChip } from "./canvass/hoursChipModel";
import AddFollowUpSheet from "./canvass/AddFollowUpSheet";
import EditForm from "./canvass/EditForm";
import PlaceSearch from "./PlaceSearch";
import { placeFill } from "../lib/visitApply";
import type { CanvassStop, CanvassStatus, DbStatus, FollowUpType } from "../types/prospect";
import {
  CANVASS_ACTIVE_STATUSES,
  CANVASS_COMPLETED_STATUSES,
  CANVASS_STATUS_LABELS,
} from "../types/prospect";
import { localTodayStr } from "../lib/date";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Statuses that permanently remove the stop — require confirm dialog */
const DESTRUCTIVE_STATUSES: CanvassStatus[] = [
  "permanently_closed", "wrong_type", "duplicate", "already_customer",
];

/** Statuses that should also blocklist the name */
const BLOCKLIST_ON_REMOVAL: CanvassStatus[] = [
  "permanently_closed", "wrong_type",
];

/** Map canvass status → db_record status for DB sync */
const CANVASS_TO_DB_STATUS: Partial<Record<CanvassStatus, DbStatus>> = {
  converted:          "converted",
  not_interested:     "canvassed",
  no_answer:          "canvassed",
  dropped_folder:     "canvassed",
  come_back:          "in_canvass",
  dmu_unavailable:    "in_canvass",
  permanently_closed: "canvassed",
  wrong_type:         "canvassed",
  duplicate:          "canvassed",
  already_customer:   "canvassed",
};

// Module-level date snapshot — avoids Date.now() / new Date() in render
const _TODAY_ISO = localTodayStr();
const _NOW_MS = new Date(_TODAY_ISO).getTime();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtTs(ts: string): string {
  if (!ts) return "";
  const d = new Date(ts);
  return (
    d.toLocaleDateString() +
    " " +
    d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
}

// HoursChip / hoursChip are extracted to ./canvass/HoursChip.tsx and
// ./canvass/hoursChip.ts. AddFollowUpSheet is extracted to
// ./canvass/AddFollowUpSheet.tsx. EditForm is extracted to
// ./canvass/EditForm.tsx.

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface CanvassCardProps {
  stop: CanvassStop;
  /** Age label, e.g. "2d ago" — provided by parent from stop.date */
  ageLabel?: string;
  /** Whether to show overdue badge */
  overdue?: boolean;
  onConvert: (stop: CanvassStop) => void;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function CanvassCard({
  stop,
  ageLabel,
  overdue,
  onConvert,
}: CanvassCardProps) {
  const { dbRecords, dispatch } = useProspects();
  const { toast } = useToast();

  // Sheet open state
  const [sheetOpen, setSheetOpen] = useState(false);

  // Local UI state (lives in detail sheet)
  const [editing, setEditing]               = useState(false);
  const [showAllNotes, setShowAllNotes]     = useState(false);
  const [showHistory, setShowHistory]       = useState(false);
  const [editingNoteIdx, setEditingNoteIdx] = useState(-1);
  const [editNoteText, setEditNoteText]     = useState("");
  const [newNote, setNewNote]               = useState("");
  const [showFollowUpSheet, setShowFollowUpSheet] = useState(false);

  const feature = useFeatures();

  // Derived
  const isCompleted = CANVASS_COMPLETED_STATUSES.includes(stop.status);
  const isConverted = stop.status === "converted";
  const isArchived  = isCompleted;

  const dbRecord = stop.fromDbId
    ? dbRecords.find((r) => r.id === stop.fromDbId)
    : null;
  const droppedCount = dbRecord?.droppedCount ?? 0;


  const notesLog = stop.notesLog ?? [];
  const history  = stop.history  ?? [];

  const todayISO        = _TODAY_ISO;
  const followUpOverdue = stop.followUpDate && stop.followUpDate < todayISO;
  const followUpDays    = stop.followUpDate
    ? Math.floor((new Date(stop.followUpDate).getTime() - new Date(todayISO).getTime()) / 86_400_000)
    : null;

  const lastContactDays = stop.lastContact
    ? Math.floor((_NOW_MS - new Date(stop.lastContact).getTime()) / 86_400_000)
    : null;
  const lastContactLabel =
    lastContactDays === 0 ? "today"
    : lastContactDays === 1 ? "yesterday"
    : lastContactDays != null ? `${lastContactDays}d ago`
    : null;

  const hours = hoursChip(stop.openTime, stop.closeTime);

  // Notes windowing
  const visibleNotes = showAllNotes ? notesLog : notesLog.slice(-3);
  const hasMoreNotes = notesLog.length > 3;

  // -------------------------------------------------------------------------
  // Handlers
  // -------------------------------------------------------------------------

  function handleStatusChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const val = e.target.value as CanvassStatus;

    // Picking "Converted" from the quick dropdown must open the full Convert
    // flow — otherwise the status is set without ever creating a lead row.
    if (val === "converted") {
      onConvert(stop);
      return;
    }

    if (DESTRUCTIVE_STATUSES.includes(val)) {
      if (!confirm(`Mark "${stop.name}" as ${CANVASS_STATUS_LABELS[val]}? This will move it to Completed.`)) return;
      if (BLOCKLIST_ON_REMOVAL.includes(val)) {
        dispatch({ type: "ADD_TO_BLOCKLIST", names: [stop.name] });
      }
    }

    dispatch({ type: "UPDATE_STOP_STATUS", id: stop.id, status: val, note: `Status → ${CANVASS_STATUS_LABELS[val]}` });

    // DB sync
    if (stop.fromDbId) {
      const dbStatus = CANVASS_TO_DB_STATUS[val];
      if (dbStatus) {
        dispatch({ type: "UPDATE_DB_RECORD", id: stop.fromDbId, updates: { status: dbStatus } });
      }
    }
  }

  function handleDropFolder() {
    dispatch({ type: "UPDATE_STOP_STATUS", id: stop.id, status: "dropped_folder", note: "Dropped folder" });
    if (stop.fromDbId) {
      dispatch({ type: "UPDATE_DB_RECORD", id: stop.fromDbId, updates: {
        status: "canvassed",
        droppedCount: (dbRecord?.droppedCount ?? 0) + 1,
      } });
    }
    toast("info", "Folder dropped");
  }

  function handleDelete() {
    if (confirm(`Remove "${stop.name}" from canvass?`)) {
      dispatch({ type: "DELETE_STOP", id: stop.id });
    }
  }

  function handleMarkInactive() {
    if (!stop.fromDbId) {
      // No-DB-record stop — just delete and blocklist so it doesn't resurface
      dispatch({ type: "DELETE_STOP", id: stop.id });
      toast("warning", `Removed ${stop.name} from canvass`);
      return;
    }
    dispatch({ type: "TOGGLE_DB_INACTIVE", id: stop.fromDbId, inactive: true });
    toast("warning", `Marked ${stop.name} inactive — retained in DB`);
  }

  function handleSaveEdit(updates: Partial<CanvassStop>) {
    dispatch({ type: "UPDATE_STOP", id: stop.id, updates });
    setEditing(false);
    toast("success", "Stop updated");
  }

  function handleAddNote() {
    const text = newNote.trim();
    if (!text) return;
    dispatch({ type: "ADD_STOP_NOTE", stopId: stop.id, text });
    setNewNote("");
  }

  function handleSaveEditNote() {
    if (editingNoteIdx < 0) return;
    const updated = notesLog.map((n, i) =>
      i === editingNoteIdx ? { ...n, text: editNoteText } : n
    );
    dispatch({ type: "UPDATE_STOP", id: stop.id, updates: { notesLog: updated } });
    setEditingNoteIdx(-1);
  }

  function handleAddFollowUp(type: FollowUpType, date: string, note: string) {
    if (!stop.fromDbId) return;
    dispatch({
      type: "ADD_ACCOUNT_FOLLOW_UP",
      followUp: {
        dbRecordId: stop.fromDbId,
        canvassStopId: stop.id,
        type,
        date,
        note,
        completed: false,
      },
    });
    toast("success", "Follow-up added");
  }

  function handleCall() {
    if (!stop.phone) return;
    dispatch({ type: "ADD_STOP_NOTE", stopId: stop.id, text: `Called ${stop.phone}` });
    window.location.href = `tel:${stop.phone}`;
  }

  function handleText() {
    if (!stop.phone) return;
    dispatch({ type: "ADD_STOP_NOTE", stopId: stop.id, text: `Texted ${stop.phone}` });
    window.location.href = `sms:${stop.phone}`;
  }


  // -------------------------------------------------------------------------
  // Derived rendering values
  // -------------------------------------------------------------------------

  const mapsUrl = (() => {
    const q = encodeURIComponent(
      `${stop.name} ${stop.address} ${stop.city} ${stop.state} ${stop.zip}`.trim(),
    );
    return `https://www.google.com/maps/search/?api=1&query=${q}`;
  })();

  const archivedBg = isConverted
    ? "bg-ok-soft border-ok/30"
    : "bg-raised border-line opacity-75";

  const cardBase = `rounded-lg border transition-colors ${
    isArchived
      ? archivedBg
      : "bg-surface border-line hover:border-accent/30"
  }`;

  // -------------------------------------------------------------------------
  // Compact card render
  // -------------------------------------------------------------------------

  const addressLine = stop.address
    ? [stop.address, stop.city, stop.state, stop.zip].filter(Boolean).join(", ")
    : null;

  return (
    <>
      {/* ── Compact card ── */}
      <div className={cardBase}>
        <div className="flex items-stretch">
          {/* Left tap area — opens detail sheet */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setSheetOpen(true)}
            onKeyDown={(e) => e.key === "Enter" && setSheetOpen(true)}
            className="flex-1 min-w-0 p-3 cursor-pointer select-none"
          >
            {/* Name + open indicator */}
            <div className="flex items-center gap-1.5 mb-0.5">
              <span className="text-sm font-semibold text-fg-strong truncate">{stop.name}</span>
              <ChevronRight size={13} className="text-fg-subtle shrink-0" />
            </div>

            {/* Date + age */}
            {(stop.date || ageLabel) && (
              <div className="text-[11px] text-fg-subtle mb-1">
                {stop.date}
                {ageLabel && <> · <span className="text-fg-muted">{ageLabel}</span></>}
              </div>
            )}

            {/* Address (one line, truncated) */}
            {addressLine && (
              <div className="flex items-center gap-1 text-[11px] text-fg-subtle truncate mb-1">
                <MapPin size={10} className="shrink-0" />
                <span className="truncate">{addressLine}</span>
              </div>
            )}

            {/* Badges row */}
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              {droppedCount > 0 && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-alt-soft text-alt-fg">
                  {droppedCount}× dropped
                </span>
              )}
              {overdue && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-danger-soft text-danger-fg">
                  Overdue
                </span>
              )}
            </div>
          </div>

          {/* Right column — status control + hours chip; stop propagation so taps here don't open sheet */}
          <div
            className="flex flex-col items-end justify-center gap-1.5 px-2.5 py-2 shrink-0 border-l border-line"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {hours && <HoursChip label={hours.label} isOpen={hours.isOpen} />}
            {isArchived ? (
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${isConverted ? "bg-ok-soft text-ok-fg" : "bg-raised text-fg-muted"}`}>
                {CANVASS_STATUS_LABELS[stop.status]}
              </span>
            ) : (
              <select
                value={stop.status}
                onChange={handleStatusChange}
                className="bg-page border border-line rounded px-2 py-1 text-xs text-fg-2 max-w-[160px]"
              >
                {CANVASS_ACTIVE_STATUSES.map((s) => (
                  <option key={s} value={s}>{CANVASS_STATUS_LABELS[s]}</option>
                ))}
                <option disabled>──────────</option>
                {CANVASS_COMPLETED_STATUSES.map((s) => (
                  <option key={s} value={s}>{CANVASS_STATUS_LABELS[s]}</option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* ── Detail sheet ── */}
      {sheetOpen && (
        <ResponsiveModal
          title={stop.name}
          onClose={() => { setSheetOpen(false); setEditing(false); }}
          maxWidth="max-w-2xl"
        >
          <div className="px-4 sm:px-6 py-4 space-y-4">
            {editing ? (
              /* Edit form replaces read-only content when editing */
              <EditForm
                stop={stop}
                onSave={handleSaveEdit}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <>
                {/* Bare stop (e.g. a name-only voice memo): find it on Google to fill + link. */}
                {(!stop.address || stop.lat == null) && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-warn-fg">
                      <MapPin size={12} /> No address on this stop — find it to fill it in:
                    </div>
                    <PlaceSearch
                      initialQuery={stop.name}
                      city={stop.city}
                      stops={[]}
                      dbRecords={dbRecords}
                      showStops={false}
                      onPickStop={() => undefined}
                      onPickPlace={(p) => {
                        const dbId = p.placeId && dbRecords.some((r) => r.id === p.placeId) ? p.placeId : "";
                        dispatch({ type: "UPDATE_STOP", id: stop.id, updates: placeFill(stop, p, dbId) });
                        toast("success", `${stop.name} filled from ${p.name}`);
                      }}
                    />
                  </div>
                )}
                {/* ── Contact rows ── */}
                <div className="space-y-1">
                  {stop.address && (
                    <div className="flex items-center gap-2 text-sm text-fg-muted">
                      <MapPin size={13} className="shrink-0" />
                      <span>
                        {stop.address}{stop.city ? `, ${stop.city}` : ""}{stop.state ? ` ${stop.state}` : ""} {stop.zip}
                      </span>
                    </div>
                  )}
                  {stop.phone && (
                    <div className="flex items-center gap-2 text-sm text-fg-muted">
                      <Phone size={13} className="shrink-0" />
                      <a href={`tel:${stop.phone}`} className="hover:text-accent-fg transition-colors">{stop.phone}</a>
                    </div>
                  )}
                  {stop.email && (
                    <div className="flex items-center gap-2 flex-wrap text-sm text-fg-muted">
                      <div className="flex items-center gap-2">
                        <Mail size={13} className="shrink-0" />
                        <a href={`mailto:${stop.email}`} className="hover:text-accent-fg transition-colors">{stop.email}</a>
                      </div>
                    </div>
                  )}
                  {stop.website && (
                    <div className="flex items-center gap-2 text-sm text-fg-muted">
                      <Globe size={13} className="shrink-0" />
                      <a href={stop.website} target="_blank" rel="noreferrer" className="hover:text-accent-fg transition-colors truncate">
                        {stop.website}
                      </a>
                    </div>
                  )}
                  {stop.menuLink && (
                    <div className="flex items-center gap-2 text-sm text-fg-muted">
                      <ExternalLink size={13} className="shrink-0" />
                      <a href={stop.menuLink} target="_blank" rel="noreferrer" className="hover:text-accent-fg transition-colors">
                        View menu
                      </a>
                    </div>
                  )}
                </div>

                {/* ── Follow-up + last contact ── */}
                {(stop.followUpDate || lastContactLabel) && (
                  <div className="flex flex-wrap gap-3 text-[12px] pt-1 border-t border-line">
                    {stop.followUpDate && (
                      <span className={followUpOverdue ? "text-danger-fg" : "text-fg-muted"}>
                        Follow-up: {stop.followUpDate}
                        {followUpOverdue && ` (${Math.abs(followUpDays!)}d overdue)`}
                        {followUpDays === 0 && " (today)"}
                        {typeof followUpDays === "number" && followUpDays > 0 && ` (in ${followUpDays}d)`}
                      </span>
                    )}
                    {lastContactLabel && (
                      <span className="text-fg-subtle">Last contact: {lastContactLabel}</span>
                    )}
                  </div>
                )}

                {/* ── Storefront photos + voice memos ── */}
                <div className="pt-3 border-t border-line">
                  <MediaStrip stopIds={[stop.id]} attachTo={{ stopId: stop.id }} />
                </div>

                {/* ── Notes log ── */}
                <div className="pt-3 border-t border-line">
                    {hasMoreNotes && (
                      <button
                        onClick={() => setShowAllNotes((p) => !p)}
                        className="text-[11px] text-accent-fg hover:text-accent-fg mb-1.5 flex items-center gap-1 transition-colors"
                      >
                        <StickyNote size={11} />
                        {showAllNotes ? "Show recent" : `View all (${notesLog.length}) notes`}
                      </button>
                    )}

                    <div className="space-y-1">
                      {visibleNotes.map((note, vi) => {
                        const realIdx = showAllNotes ? vi : Math.max(0, notesLog.length - 3) + vi;
                        const isEditing = editingNoteIdx === realIdx;
                        const isActivity = note.system;
                        return (
                          <div key={note.id ?? realIdx} className="text-[11px]">
                            {isEditing ? (
                              <div className="flex gap-1.5 items-center">
                                <input
                                  value={editNoteText}
                                  onChange={(e) => setEditNoteText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleSaveEditNote();
                                    if (e.key === "Escape") setEditingNoteIdx(-1);
                                  }}
                                  className="flex-1 bg-page border border-line rounded px-2 py-1 text-xs text-fg"
                                  autoFocus
                                />
                                <button onClick={handleSaveEditNote} className="px-2 py-1 text-xs bg-accent text-accent-on rounded">OK</button>
                              </div>
                            ) : (
                              <span
                                onClick={() => {
                                  if (!isActivity) {
                                    setEditingNoteIdx(realIdx);
                                    setEditNoteText(note.text);
                                  }
                                }}
                                className={`${isActivity ? "text-fg-subtle italic" : "text-fg-2"} ${!isActivity ? "cursor-pointer hover:text-fg-strong" : ""}`}
                              >
                                <span className="text-fg-subtle mr-1">{fmtTs(note.timestamp)}</span>
                                {note.text}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex gap-1.5 mt-2">
                      <input
                        value={newNote}
                        onChange={(e) => setNewNote(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleAddNote()}
                        placeholder="Add note…"
                        className="flex-1 bg-page border border-line rounded px-2 py-1.5 text-xs text-fg placeholder:text-fg-subtle"
                      />
                      <button
                        onClick={handleAddNote}
                        disabled={!newNote.trim()}
                        className="px-2 py-1.5 text-xs bg-accent hover:bg-accent-strong text-accent-on rounded transition-colors disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                </div>

                {/* ── History timeline ── */}
                {feature("stop_history") && history.length > 0 && (
                  <div className="pt-1">
                    <button
                      onClick={() => setShowHistory((p) => !p)}
                      className="flex items-center gap-1 text-[11px] text-fg-subtle hover:text-fg-2 transition-colors"
                    >
                      <History size={11} />
                      {showHistory ? "Hide" : "Show"} history ({history.length})
                    </button>
                    {showHistory && (
                      <div className="mt-1.5 pl-3 border-l-2 border-line space-y-1">
                        {history.map((h, i) => (
                          <div key={i} className="text-[11px] text-fg-subtle">
                            <span className="text-fg-subtle mr-1">{fmtTs(h.timestamp)}</span>
                            {CANVASS_STATUS_LABELS[h.status] ?? h.status}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* ── AI context ── */}
                {feature("ai_notes") && dbRecord && (
                  <div className="pt-1">
                    <AiContextSection recordId={dbRecord.id} recordName={dbRecord.businessName} />
                  </div>
                )}

                {/* ── Actions row ── */}
                <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-line">
                  {stop.phone && (
                    <button
                      onClick={handleCall}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-accent-fg bg-page border border-line rounded transition-colors"
                    >
                      <Phone size={11} /> Call
                    </button>
                  )}
                  {stop.phone && (
                    <button
                      onClick={handleText}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-alt-fg bg-page border border-line rounded transition-colors"
                    >
                      <MessageSquare size={11} /> Text
                    </button>
                  )}

                  {stop.address && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-accent-fg bg-page border border-line rounded transition-colors"
                    >
                      <Navigation size={11} /> Navigate
                    </a>
                  )}

                  <button
                    onClick={() => setEditing(true)}
                    className="flex items-center gap-1 px-2 py-1 text-xs text-fg-muted hover:text-fg bg-page border border-line rounded transition-colors"
                  >
                    <Edit2 size={11} /> Edit
                  </button>

                  {!isArchived && stop.status !== "dropped_folder" && (
                    <button
                      onClick={handleDropFolder}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-ok-fg hover:text-ok-fg bg-ok-soft border border-ok/20 rounded transition-colors"
                    >
                      <ChevronDown size={11} />
                      Drop Folder{droppedCount > 0 ? ` (${droppedCount})` : ""}
                    </button>
                  )}

                  {!isArchived && (
                    <button
                      onClick={() => onConvert(stop)}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-ok-fg hover:text-ok-fg bg-ok-soft border border-ok/20 rounded transition-colors"
                    >
                      <ArrowRight size={11} /> Convert
                    </button>
                  )}

                  {feature("mark_inactive") && !isArchived && (
                    <button
                      onClick={handleMarkInactive}
                      title="Hide from all lists — record stays in DB for future"
                      className="flex items-center gap-1 px-2 py-1 text-xs text-fg-2 hover:text-fg-strong bg-raised border border-line rounded transition-colors"
                    >
                      <Ban size={11} /> Mark Inactive
                    </button>
                  )}

                  <button
                    onClick={handleDelete}
                    className="flex items-center gap-1 px-2 py-1 text-xs text-danger-fg hover:text-danger-fg bg-danger-soft border border-danger/20 rounded transition-colors"
                  >
                    <Trash2 size={11} /> Delete
                  </button>

                  {/* Add Follow-Up — always visible; disabled when no DB record linked */}
                  <button
                    onClick={() => stop.fromDbId ? setShowFollowUpSheet((p) => !p) : undefined}
                    disabled={!stop.fromDbId}
                    title={stop.fromDbId ? "Add follow-up" : "Follow-ups attach to a database record. Convert this stop to a lead or add it from the database first."}
                    className="flex items-center gap-1 px-2 py-1 text-xs text-accent-fg hover:text-accent-fg bg-accent-soft border border-accent/20 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <PlusCircle size={11} /> Add Follow-Up
                  </button>

                </div>


                {/* ── Add Follow-Up sheet ── */}
                {showFollowUpSheet && stop.fromDbId && (
                  <AddFollowUpSheet
                    onClose={() => setShowFollowUpSheet(false)}
                    onAdd={handleAddFollowUp}
                  />
                )}
              </>
            )}
          </div>
        </ResponsiveModal>
      )}
    </>
  );
}
