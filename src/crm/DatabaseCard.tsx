/**
 * DatabaseCard — RecordRow + RecordDetail sub-components for the BrowsePanel.
 *
 * Features:
 *  - Group (grp) badge on card row + editable in RecordDetail (metadata.grp)
 *  - Social media links (fb, ig) in RecordDetail (metadata.fb / metadata.ig)
 *  - NAICS code & description in RecordDetail (metadata.naics / metadata.naicsDesc)
 *  - Business hours display in RecordDetail (metadata.hours)
 *  - Menu link as separate field (metadata.mn || menuLink)
 *  - Inline notes preview (first 90 chars) on card row
 */

import { useState } from "react";
import {
  ChevronDown, ChevronUp, CheckSquare, Square,
  Star, Phone, Mail, Globe, ExternalLink, MapPin, Users,
  Facebook, Instagram, ArrowRight, Calendar, X, Plus, Ban, RotateCcw,
} from "lucide-react";
import type { DbRecord, DbPriority, DbStatus, RecordMetadata } from "../types/prospect";
import { DB_STATUS_LABELS } from "../types/prospect";
import { tierStyle } from "./tierDisplay";
import AiContextSection from "./AiContextSection";
import { useProspects } from "../store/ProspectStore";
import { localTodayStr } from "../lib/date";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PRIORITY_CONFIG: Record<DbPriority, { label: string; color: string; bg: string; icon?: string }> = {
  fire:  { label: "Fire", color: "text-danger-fg",    bg: "bg-danger-soft",    icon: "🔥" },
  hot:   { label: "Hot",  color: "text-hot-fg", bg: "bg-hot-soft" },
  warm:  { label: "Warm", color: "text-warn-fg", bg: "bg-warn-soft" },
  cold:  { label: "Cold", color: "text-accent-fg",   bg: "bg-accent-soft"  },
  dead:  { label: "Dead", color: "text-fg-subtle",  bg: "bg-raised" },
};

const STATUS_COLORS: Record<DbStatus, string> = {
  unworked:  "bg-raised text-fg-muted",
  in_canvass: "bg-alt-soft text-alt-fg",
  canvassed: "bg-info-soft text-info-fg",
  converted: "bg-ok-soft text-ok-fg",
  lead:      "bg-accent-soft text-accent-fg",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayISO() {
  return localTodayStr();
}

function isOnCooldown(rec: DbRecord): boolean {
  if (!rec.cooldownDate) return false;
  return rec.cooldownDate > todayISO();
}

function scoreColor(score: number): string {
  if (score >= 85) return "text-ok-fg";
  if (score >= 65) return "text-warn-fg";
  if (score >= 45) return "text-hot-fg";
  return "text-danger-fg";
}

function scoreBarColor(score: number): string {
  if (score >= 85) return "bg-ok";
  if (score >= 65) return "bg-warn";
  if (score >= 45) return "bg-hot";
  return "bg-danger";
}

function renderStars(rating: number) {
  const full = Math.floor(rating);
  const half = rating - full >= 0.5;
  return (
    <span className="inline-flex items-center gap-0.5 text-warn-fg">
      {Array.from({ length: 5 }, (_, i) => (
        <Star
          key={i}
          size={12}
          className={i < full ? "fill-warn-fg" : half && i === full ? "fill-warn-fg" : "text-fg-subtle"}
        />
      ))}
      <span className="ml-1 text-xs text-fg-muted">{rating.toFixed(1)}</span>
    </span>
  );
}

/** Ensure URL has a scheme for use in <a href>. */
function safeUrl(url: string): string {
  if (!url) return "";
  return url.startsWith("http") ? url : `https://${url}`;
}

// ---------------------------------------------------------------------------
// Small badge components
// ---------------------------------------------------------------------------

function PriorityBadge({ priority }: { priority: DbPriority }) {
  const cfg = PRIORITY_CONFIG[priority];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${cfg.bg} ${cfg.color}`}>
      {cfg.icon && <span>{cfg.icon}</span>}
      {cfg.label}
    </span>
  );
}

function StatusBadge({ status }: { status: DbStatus }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[status]}`}>
      {DB_STATUS_LABELS[status]}
    </span>
  );
}

/** Small pill for the group tag. */
function GroupBadge({ grp }: { grp: string }) {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-info-soft text-info-fg border border-info/20">
      {grp}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ToastFn = (type: "success" | "error" | "warning" | "info", message: string) => void;

export interface RecordRowProps {
  record: DbRecord;
  isSelected: boolean;
  isExpanded: boolean;
  onToggleSelect: () => void;
  onToggleExpand: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dispatch: React.Dispatch<any>;
  toast: ToastFn;
}

// ---------------------------------------------------------------------------
// RecordRow
// ---------------------------------------------------------------------------

export function RecordRow({
  record,
  isSelected,
  isExpanded,
  onToggleSelect,
  onToggleExpand,
  dispatch,
  toast,
}: RecordRowProps) {
  const r = record;
  const grp = r.metadata?.grp;
  const notesPreview = r.notes?.trim()
    ? r.notes.trim().slice(0, 90) + (r.notes.trim().length > 90 ? "…" : "")
    : null;

  const tier = tierStyle(r.metadata?.rv_revenue_tier);

  return (
    <div
      className={`relative overflow-hidden rounded-lg border transition-colors ${
        isSelected
          ? "border-accent/40 bg-accent-soft/50"
          : "border-line bg-surface hover:border-line-strong"
      } ${r.inactive ? "opacity-60" : ""}`}
    >
      {/* Left-edge tier accent bar */}
      {tier && <div className={`absolute left-0 top-0 bottom-0 w-1 ${tier.bar}`} />}
      {/* Summary row */}
      <div
        className="flex items-center gap-3 px-3 py-2 cursor-pointer"
        onClick={onToggleExpand}
      >
        <button
          onClick={(e) => { e.stopPropagation(); onToggleSelect(); }}
          className="text-fg-subtle hover:text-accent-fg shrink-0"
        >
          {isSelected
            ? <CheckSquare size={16} className="text-accent-fg" />
            : <Square size={16} />}
        </button>

        <div className="flex-1 min-w-0">
          {/* Line 1: name + tier anchor (score demoted when a tier is present) */}
          <div className="flex items-center gap-2">
            <span className="flex-1 min-w-0 truncate text-sm font-semibold text-fg-strong">{r.businessName}</span>
            {tier ? (
              <span className={`shrink-0 px-1.5 py-0.5 rounded text-[11px] font-bold ${tier.bg} ${tier.color}`}>
                {tier.sigil} {tier.label}
              </span>
            ) : (
              <span className={`shrink-0 text-sm font-bold tabular-nums ${scoreColor(r.score)}`}>
                {r.score}
              </span>
            )}
          </div>
          {/* Line 2: address (single line, truncated) */}
          <div className="mt-0.5 flex items-center gap-1 min-w-0 text-xs text-fg-muted">
            <MapPin size={10} className="shrink-0" />
            <span className="truncate">
              {r.address}{r.city && !r.address.toLowerCase().includes(r.city.toLowerCase()) ? `, ${r.city}` : ""}
            </span>
          </div>
          {/* Line 3: badges + stars */}
          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
            <PriorityBadge priority={r.priority} />
            <StatusBadge status={r.status} />
            {r.dayAssigned && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-alt-soft text-alt-fg">
                {r.dayAssigned}
              </span>
            )}
            {grp && <GroupBadge grp={grp} />}
            <span className="hidden xs:inline-flex items-center gap-1 text-[10px] text-fg-subtle">
              {renderStars(r.rating)}
              <span>{r.reviews}</span>
            </span>
            {/* Score demoted to a muted chip when the tier is the anchor */}
            {tier && <span className="text-[10px] text-fg-subtle tabular-nums">score {r.score}</span>}
          </div>
          {/* Contact + notes preview */}
          {(r.verifiedContactName || r.scrapedContactName) && (
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-fg-subtle truncate">
              <Users size={10} className="shrink-0" /> {r.verifiedContactName || r.scrapedContactName}
            </div>
          )}
          {notesPreview && (
            <div className="mt-0.5 text-[11px] text-fg-subtle truncate">
              {notesPreview}
            </div>
          )}
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          {/* Score bar */}
          <div className="w-10 h-1 rounded-full bg-page overflow-hidden">
            <div
              className={`h-full rounded-full ${scoreBarColor(r.score)}`}
              style={{ width: `${Math.min(r.score, 100)}%` }}
            />
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => {
                e.stopPropagation();
                const next = !r.inactive;
                dispatch({ type: "TOGGLE_DB_INACTIVE", id: r.id, inactive: next });
                toast(next ? "warning" : "success",
                  next ? `Marked ${r.businessName} inactive` : `Reactivated ${r.businessName}`);
              }}
              title={r.inactive ? "Reactivate" : "Mark inactive (retain in DB)"}
              className={`p-1 rounded ${r.inactive ? "text-ok-fg hover:bg-ok/15" : "text-fg-subtle hover:text-fg-2 hover:bg-hover"}`}
            >
              {r.inactive ? <RotateCcw size={14} /> : <Ban size={14} />}
            </button>
            {isExpanded
              ? <ChevronUp size={16} className="text-fg-subtle" />
              : <ChevronDown size={16} className="text-fg-subtle" />}
          </div>
        </div>
      </div>

      {/* Expanded detail */}
      {isExpanded && (
        <RecordDetail record={r} dispatch={dispatch} toast={toast} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RecordDetail
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function RecordDetail({ record, dispatch, toast }: { record: DbRecord; dispatch: React.Dispatch<any>; toast: ToastFn }) {
  const r = record;
  const meta = r.metadata ?? {};
  const { lists, setRecordLists } = useProspects();
  const [listPickerOpen, setListPickerOpen] = useState(false);
  const memberListIds = r.listIds ?? [];
  const availableLists = lists.filter((l) => !memberListIds.includes(l.id));

  // Editable first-class fields
  const [notes, setNotes] = useState(r.notes ?? "");
  const [verifiedContactName, setVerifiedContactName] = useState(r.verifiedContactName ?? "");
  const [verifiedContactTitle, setVerifiedContactTitle] = useState(r.verifiedContactTitle ?? "");
  const [referralSource, setReferralSource] = useState(r.referralSource ?? "");

  // Editable metadata fields
  const [grp, setGrp] = useState(meta.grp ?? "");
  const [fb, setFb] = useState(meta.fb ?? "");
  const [ig, setIg] = useState(meta.ig ?? "");
  const [naics, setNaics] = useState(meta.naics ?? "");
  const [naicsDesc, setNaicsDesc] = useState(meta.naicsDesc ?? "");

  const saveField = (field: string, value: string) => {
    dispatch({
      type: "UPDATE_DB_RECORD",
      id: r.id,
      updates: { [field]: value, updatedAt: new Date().toISOString() },
    });
    toast("success", `Updated ${field}`);
  };

  const saveMeta = (patch: Partial<RecordMetadata>) => {
    dispatch({
      type: "UPDATE_DB_RECORD",
      id: r.id,
      updates: { metadata: { ...r.metadata, ...patch }, updatedAt: new Date().toISOString() },
    });
  };

  const addToCanvass = () => {
    dispatch({ type: "DB_TO_CANVASS", ids: [r.id], date: todayISO() });
    toast("success", `Added ${r.businessName} to today's canvass`);
  };

  const convertToLead = () => {
    dispatch({ type: "BULK_UPDATE_DB_STATUS", ids: [r.id], status: "lead" as DbStatus });
    toast("success", `Marked ${r.businessName} as Lead`);
  };

  // Effective menu URL: prefer metadata.mn, fall back to menuLink
  const menuUrl = meta.mn || r.menuLink;

  return (
    <div className="px-4 pb-3 pt-1 border-t border-line space-y-3">
      {/* Info grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div>
          <span className="text-fg-subtle block mb-0.5">Type</span>
          <span className="text-fg-2">{r.type || "N/A"}</span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Area</span>
          <span className="text-fg-2">{r.area || "N/A"}</span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">ZIP</span>
          <span className="text-fg-2">{r.zip || "N/A"}</span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Dropped</span>
          <span className="text-fg-2">{r.droppedCount} times</span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Cooldown</span>
          <span className={`${isOnCooldown(r) ? "text-warn-fg" : "text-fg-2"}`}>
            {r.cooldownDate || "None"}
          </span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Tags</span>
          <span className="text-fg-2">
            {r.tags?.length ? r.tags.join(", ") : "None"}
          </span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Created</span>
          <span className="text-fg-2">
            {r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "N/A"}
          </span>
        </div>
        <div>
          <span className="text-fg-subtle block mb-0.5">Updated</span>
          <span className="text-fg-2">
            {r.updatedAt ? new Date(r.updatedAt).toLocaleDateString() : "N/A"}
          </span>
        </div>
        {r.referralSource && (
          <div>
            <span className="text-fg-subtle block mb-0.5">Referred By</span>
            <span className="text-fg-2">{r.referralSource}</span>
          </div>
        )}
      </div>

      {/* Enrichment signals — tier + provenance, license, tenure */}
      <SignalsBlock meta={meta} />

      {/* NAICS + Hours row (read-only enrichment display) */}
      {(meta.naics || meta.naicsDesc || meta.hours) && (
        <div className="flex flex-wrap gap-4 text-xs">
          {(meta.naics || meta.naicsDesc) && (
            <div>
              <span className="text-fg-subtle block mb-0.5">NAICS</span>
              <span className="text-fg-2">
                {meta.naics}
                {meta.naicsDesc && <span className="text-fg-muted"> — {meta.naicsDesc}</span>}
              </span>
            </div>
          )}
          {meta.hours && (
            <div className="flex-1 min-w-0">
              <span className="text-fg-subtle block mb-0.5">Hours</span>
              <span className="text-fg-2 whitespace-pre-line">{meta.hours}</span>
            </div>
          )}
        </div>
      )}

      {/* Contact links */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {(r.verifiedPhone || r.scrapedPhone) && (
          <a href={`tel:${r.verifiedPhone || r.scrapedPhone}`} className="flex items-center gap-1 text-accent-fg hover:text-accent-fg">
            <Phone size={12} /> {r.verifiedPhone || r.scrapedPhone}
          </a>
        )}
        {(r.verifiedEmail || r.scrapedEmail) && (
          <a href={`mailto:${r.verifiedEmail || r.scrapedEmail}`} className="flex items-center gap-1 text-accent-fg hover:text-accent-fg">
            <Mail size={12} /> {r.verifiedEmail || r.scrapedEmail}
          </a>
        )}
        {r.website && (
          <a
            href={safeUrl(r.website)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-accent-fg hover:text-accent-fg"
          >
            <Globe size={12} /> Website
          </a>
        )}
        {menuUrl && (
          <a
            href={safeUrl(menuUrl)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-accent-fg hover:text-accent-fg"
          >
            <ExternalLink size={12} /> Menu
          </a>
        )}
        {meta.fb && (
          <a
            href={safeUrl(meta.fb)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-accent-fg hover:text-accent-fg"
          >
            <Facebook size={12} /> Facebook
          </a>
        )}
        {meta.ig && (
          <a
            href={safeUrl(meta.ig)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-accent-fg hover:text-accent-fg"
          >
            <Instagram size={12} /> Instagram
          </a>
        )}
      </div>

      {/* Editable fields */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Contact Name</label>
          <input
            value={verifiedContactName}
            onChange={(e) => setVerifiedContactName(e.target.value)}
            onBlur={() => saveField("verifiedContactName", verifiedContactName)}
            placeholder={r.scrapedContactName || ""}
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
          {r.scrapedContactName && (
            <p className="text-[10px] text-fg-subtle mt-0.5 truncate">Scraped: {r.scrapedContactName}</p>
          )}
        </div>
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Contact Title</label>
          <input
            value={verifiedContactTitle}
            onChange={(e) => setVerifiedContactTitle(e.target.value)}
            onBlur={() => saveField("verifiedContactTitle", verifiedContactTitle)}
            placeholder={r.scrapedContactTitle || ""}
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
          {r.scrapedContactTitle && (
            <p className="text-[10px] text-fg-subtle mt-0.5 truncate">Scraped: {r.scrapedContactTitle}</p>
          )}
        </div>
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Group</label>
          <input
            value={grp}
            onChange={(e) => setGrp(e.target.value)}
            onBlur={() => saveMeta({ grp: grp.trim() || undefined })}
            placeholder="e.g. ai-seed"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
      </div>

      {/* Referral */}
      <div className="grid grid-cols-1 gap-2">
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Referred By</label>
          <input
            value={referralSource}
            onChange={(e) => setReferralSource(e.target.value)}
            onBlur={() => saveField("referralSource", referralSource)}
            placeholder="Name or source"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
      </div>

      {/* Social + NAICS editable row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Facebook URL</label>
          <input
            value={fb}
            onChange={(e) => setFb(e.target.value)}
            onBlur={() => saveMeta({ fb: fb.trim() || undefined })}
            placeholder="facebook.com/…"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Instagram URL</label>
          <input
            value={ig}
            onChange={(e) => setIg(e.target.value)}
            onBlur={() => saveMeta({ ig: ig.trim() || undefined })}
            placeholder="instagram.com/…"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">NAICS Code</label>
          <input
            value={naics}
            onChange={(e) => setNaics(e.target.value)}
            onBlur={() => saveMeta({ naics: naics.trim() || undefined })}
            placeholder="561730"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
        <div>
          <label className="text-[10px] text-fg-subtle uppercase tracking-wider">NAICS Desc</label>
          <input
            value={naicsDesc}
            onChange={(e) => setNaicsDesc(e.target.value)}
            onBlur={() => saveMeta({ naicsDesc: naicsDesc.trim() || undefined })}
            placeholder="Landscaping Services"
            className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>
      </div>

      {/* Notes */}
      <div>
        <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Notes</label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => saveField("notes", notes)}
          rows={2}
          className="w-full mt-0.5 px-2 py-1.5 bg-page border border-line rounded text-xs text-fg focus:outline-none focus:border-accent/50 resize-none"
        />
      </div>

      {/* Lists */}
      <div>
        <label className="text-[10px] text-fg-subtle uppercase tracking-wider">Lists</label>
        <div className="flex flex-wrap items-center gap-1.5 mt-1">
          {memberListIds.length === 0 && !listPickerOpen && (
            <span className="text-[11px] text-fg-subtle">No lists</span>
          )}
          {memberListIds.map((lid) => {
            const l = lists.find((x) => x.id === lid);
            if (!l) return null;
            return (
              <span
                key={lid}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-soft text-accent-fg text-[11px]"
              >
                {l.name}
                <button
                  onClick={() => {
                    setRecordLists(r.id, lid, "remove").catch((e) =>
                      toast("error", `Remove failed: ${e instanceof Error ? e.message : String(e)}`),
                    );
                  }}
                  className="hover:text-danger-fg"
                  aria-label={`Remove from ${l.name}`}
                >
                  <X size={10} />
                </button>
              </span>
            );
          })}
          {listPickerOpen ? (
            <>
              {availableLists.map((l) => (
                <button
                  key={l.id}
                  onClick={() => {
                    setRecordLists(r.id, l.id, "add").catch((e) =>
                      toast("error", `Add failed: ${e instanceof Error ? e.message : String(e)}`),
                    );
                    setListPickerOpen(false);
                  }}
                  className="px-2 py-0.5 rounded-full border border-line text-fg-2 text-[11px] hover:bg-raised"
                >
                  {l.name}
                </button>
              ))}
              {availableLists.length === 0 && (
                <span className="text-[11px] text-fg-subtle">No more lists — create one in the Lists bar above</span>
              )}
              <button
                onClick={() => setListPickerOpen(false)}
                className="text-[11px] text-fg-subtle hover:text-fg-2 px-1"
              >
                Cancel
              </button>
            </>
          ) : (
            availableLists.length > 0 && (
              <button
                onClick={() => setListPickerOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed border-line-strong text-fg-muted text-[11px] hover:border-accent/50 hover:text-accent-fg"
              >
                <Plus size={10} /> Add to list
              </button>
            )
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          onClick={addToCanvass}
          className="px-3 py-1.5 rounded-md bg-accent text-xs text-accent-on font-medium hover:bg-accent-strong transition-colors flex items-center gap-1"
        >
          <Calendar size={12} /> Add to Canvass
        </button>
        <button
          onClick={convertToLead}
          className="px-3 py-1.5 rounded-md bg-ok text-xs text-ok-on font-medium hover:bg-ok-strong transition-colors flex items-center gap-1"
        >
          <ArrowRight size={12} /> Convert to Lead
        </button>
        <button
          onClick={() => {
            const next = !r.inactive;
            dispatch({ type: "TOGGLE_DB_INACTIVE", id: r.id, inactive: next });
            toast(next ? "warning" : "success",
              next ? `Marked ${r.businessName} inactive` : `Reactivated ${r.businessName}`);
          }}
          className="px-3 py-1.5 rounded-md bg-raised text-xs text-fg font-medium hover:bg-hover transition-colors flex items-center gap-1"
          title={r.inactive ? "Reactivate — show in lists again" : "Hide from Database/Canvass/Route/Corridor, retain in DB"}
        >
          {r.inactive ? <><RotateCcw size={12} /> Reactivate</> : <><Ban size={12} /> Mark Inactive</>}
        </button>
      </div>

      {/* AI context notes (collapsed by default) */}
      <AiContextSection recordId={r.id} recordName={r.businessName} />
    </div>
  );
}

/**
 * Enrichment "Signals" block. Renders the curated-import tier +
 * provenance, ABC license, and SoS tenure — honoring the correctness flags:
 *  - ABC date/years are NEVER shown as business tenure (renewal-cycle artifact).
 *  - SoS tenure shows only when match confidence is HIGH/MEDIUM.
 *  - rv_* rates are marked "(estimated)" when derived from a lifetime estimate.
 * Renders nothing when there are no signals to show.
 */
function SignalsBlock({ meta }: { meta: RecordMetadata }) {
  const tier = tierStyle(meta.rv_revenue_tier);
  const estimated = meta.rv_data_source === "lifetime_estimate";

  // Provenance pieces (velocity / total / rating), only what's present.
  const prov: string[] = [];
  if (meta.rv_reviews_per_month_recent != null) {
    prov.push(`${meta.rv_reviews_per_month_recent} rev/mo${estimated ? " (est.)" : ""}`);
  }
  if (meta.rv_total_reviews != null) prov.push(`${meta.rv_total_reviews} total`);
  if (meta.rv_avg_rating != null) prov.push(`${meta.rv_avg_rating}★`);

  const hasAbc = !!meta.abc_license_type;
  const sosConfident =
    meta.sos_match_confidence === "HIGH" || meta.sos_match_confidence === "MEDIUM";
  const hasSos = sosConfident && meta.sos_tenure_years != null;

  if (!tier && prov.length === 0 && !hasAbc && !hasSos) return null;

  return (
    <div className="rounded-lg border border-line bg-page p-3 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] uppercase tracking-wider text-fg-subtle">Signals</span>
        {tier && (
          <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${tier.bg} ${tier.color}`}>
            {tier.sigil} {tier.label}
          </span>
        )}
        {prov.length > 0 && (
          <span className="text-xs text-fg-muted">{prov.join(" · ")}</span>
        )}
      </div>
      {hasAbc && (
        <div className="text-xs text-fg-muted">
          <span className="text-fg-subtle">License:</span> {meta.abc_license_type}
        </div>
      )}
      {hasSos && (
        <div className="text-xs text-fg-muted">
          <span className="text-fg-subtle">In business:</span> ~{meta.sos_tenure_years} yr
          {meta.sos_entity_name ? ` · ${meta.sos_entity_name}` : ""}
        </div>
      )}
    </div>
  );
}
