// Slide-over drawer showing and editing one lead: contact info, stage, fixes, quote, activity.
import { useState } from "react";
import { FixesQuote } from "./FixesQuote";
import { useBackHandler } from "../../hooks/useBackHandler";
import {
  Users,
  Plus,
  X,
  Phone,
  Mail,
  MapPin,
  Globe,
  Tag,
  CheckCircle2,
  Circle,
  Trash2,
  ExternalLink,
  StickyNote,
  ArrowDownCircle,
  MessageSquare,
  Navigation,
  ArrowLeft,
  Pencil,
  Save,
} from "lucide-react";
import { useProspects } from "../../store/ProspectStore";
import type {
  ProspectLead,
  Stage,
  ActivityType,
  CanvassStatus,
} from "../../types/prospect";
import { BUSINESS_SEGMENTS, CANVASS_ACTIVE_STATUSES, CANVASS_STATUS_LABELS } from "../../types/prospect";
import AddressInput from "../../components/ui/AddressInput";
import BusinessLookup, { type PlaceCandidate } from "../../components/ui/BusinessLookup";
import LookupMergePanel, { type LookupPatch } from "../../components/ui/LookupMergePanel";
import LeadMediaSection from "../media/LeadMediaSection";
import { useFeatures } from "../../hooks/useFeature";
import { StageBadge, PriorityBadge } from "./Badges";
import { ALL_STAGES, SOURCES, ACTIVITY_ICONS, ACTIVITY_LABELS, ACTIVITY_TYPES } from "./stageConfig";
import { formatCurrency, formatDate, formatDateTime, isOverdue, mapsNavUrl, todayISO } from "./helpers";


// ---------------------------------------------------------------------------
// Lead Detail Drawer — shared by both Leads surfaces. Verbatim extraction
// from LeadsTab.tsx, .
//
// ---------------------------------------------------------------------------

export function LeadDetailDrawer({
  lead,
  onClose,
  dispatch,
  toast,
}: {
  lead: ProspectLead;
  onClose: () => void;
  dispatch: ReturnType<typeof useProspects>["dispatch"];
  toast: (type: "success" | "error" | "warning" | "info", msg: string) => void;
}) {
  const [noteDraft, setNoteDraft] = useState(lead.notes);
  const [activityType, setActivityType] = useState<ActivityType>("call");
  const [activityText, setActivityText] = useState("");
  const [fuDate, setFuDate] = useState("");
  const [fuNote, setFuNote] = useState("");
  const [newTag, setNewTag] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDemoteConfirm, setShowDemoteConfirm] = useState(false);
  const [demoteStatus, setDemoteStatus] = useState<CanvassStatus>("not_visited");
  const [demoteNotes, setDemoteNotes] = useState("");
  const feature = useFeatures();
  const [showFuForm, setShowFuForm] = useState(false);
  const [showActivityForm, setShowActivityForm] = useState(false);

  // Edit mode
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({ ...lead });
  const setField = (field: string, value: string | number | string[] | null) =>
    setEditForm((f) => ({ ...f, [field]: value }));

  // Lookup candidate awaiting review in the merge panel (edit mode only).
  const [lookupPick, setLookupPick] = useState<PlaceCandidate | null>(null);
  const applyLookup = (patch: LookupPatch) => {
    setEditForm((f) => ({ ...f, ...patch }));
    setLookupPick(null);
  };

  const handleStartEdit = () => {
    setEditForm({ ...lead });
    setLookupPick(null);
    setIsEditing(true);
  };

  const handleSaveEdit = () => {
    if (!editForm.name.trim()) return;
    dispatch({ type: "UPDATE_LEAD", id: lead.id, updates: editForm });
    toast("success", "Lead updated");
    setLookupPick(null);
    setIsEditing(false);
  };

  useBackHandler(() => { onClose(); return true; });

  /** One-shot activity log used by tel:/sms: quick-action buttons. */
  const quickLogActivity = (type: ActivityType, text: string) => {
    dispatch({ type: "ADD_ACTIVITY", leadId: lead.id, activity: { type, text } });
  };

  const handleSaveNotes = () => {
    if (noteDraft !== lead.notes) {
      dispatch({ type: "UPDATE_LEAD", id: lead.id, updates: { notes: noteDraft } });
      toast("success", "Notes saved");
    }
  };

  const handleAddActivity = () => {
    if (!activityText.trim()) return;
    dispatch({ type: "ADD_ACTIVITY", leadId: lead.id, activity: { type: activityType, text: activityText.trim() } });
    setActivityText("");
    setShowActivityForm(false);
    toast("success", "Activity logged");
  };

  const handleAddFollowUp = () => {
    if (!fuDate) return;
    dispatch({
      type: "ADD_FOLLOW_UP",
      leadId: lead.id,
      followUp: { leadId: lead.id, date: fuDate, note: fuNote.trim(), completed: false },
    });
    setFuDate("");
    setFuNote("");
    setShowFuForm(false);
    toast("success", "Follow-up scheduled");
  };

  const handleCompleteFollowUp = (fuId: string) => {
    dispatch({ type: "COMPLETE_FOLLOW_UP", leadId: lead.id, followUpId: fuId });
  };

  const handleStageChange = (stage: Stage) => {
    if (stage === lead.stage) return;
    dispatch({ type: "MOVE_STAGE", id: lead.id, stage });
    toast("success", `Moved to ${stage}`);
  };

  const handleDelete = () => {
    dispatch({ type: "DELETE_LEAD", id: lead.id });
    toast("success", "Lead deleted");
    onClose();
  };

  const handleDemote = () => {
    dispatch({
      type: "DEMOTE_LEAD_TO_CANVASS",
      leadId: lead.id,
      stop: {
        name: lead.name,
        address: lead.address,
        city: lead.city,
        state: lead.state,
        zip: lead.zip,
        phone: lead.phone,
        email: lead.email,
        website: lead.website,
        status: demoteStatus,
        date: todayISO(),
        priority: 0,
        notes: demoteNotes.trim(),
        followUpDate: "",
        fromDbId: "",
      },
    });
    toast("info", `${lead.name} demoted to canvass`);
    onClose();
  };

  /**
   * Opens demo-builder in a new tab pre-filled with lead context.
   * ProspectLead does not carry
   * fromDbId (that field lives on CanvassStop), so we use lead.id as the
   * pt_record_id when available — it may be a place_id if the lead was
   * promoted from a canvass stop that originated from db_records.
   */

  const handleAddTag = () => {
    if (!newTag.trim()) return;
    const tag = newTag.trim().toLowerCase();
    if (lead.tags.includes(tag)) { setNewTag(""); return; }
    dispatch({ type: "UPDATE_LEAD", id: lead.id, updates: { tags: [...lead.tags, tag] } });
    setNewTag("");
  };

  const handleRemoveTag = (tag: string) => {
    dispatch({ type: "UPDATE_LEAD", id: lead.id, updates: { tags: lead.tags.filter((t) => t !== tag) } });
  };

  const inputClass = "w-full bg-page border border-line rounded px-3 py-2 text-[12px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50";
  const sectionTitle = "text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-2";

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-40 bg-scrim" onClick={onClose} />

      {/* Drawer */}
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full sm:max-w-lg bg-surface border-l border-line shadow-2xl overflow-y-auto animate-in slide-in-from-right" style={{ paddingBottom: "var(--sab)" }}>
        {/* Header */}
        <div
          className="sticky top-0 bg-surface border-b border-line px-5 py-4 z-10"
          style={{ paddingTop: "calc(var(--sat) + 1rem)" }}
        >
          <div className="flex items-center gap-3 mb-2">
            <button
              onClick={isEditing ? () => { setLookupPick(null); setIsEditing(false); } : onClose}
              aria-label="Back"
              className="text-fg-muted hover:text-fg shrink-0 -ml-1 p-1 rounded hover:bg-raised"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-[15px] font-semibold text-fg-strong truncate flex-1">
              {isEditing ? "Edit Lead" : lead.name}
            </h2>
            {isEditing ? (
              <button
                onClick={handleSaveEdit}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-accent hover:bg-accent-strong text-accent-on text-[12px] font-medium rounded-lg transition-colors shrink-0"
              >
                <Save className="w-3.5 h-3.5" /> Save
              </button>
            ) : (
              <button
                onClick={handleStartEdit}
                aria-label="Edit"
                className="text-fg-muted hover:text-fg shrink-0 p-1 rounded hover:bg-raised"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            {!isEditing && (
              <button onClick={onClose} aria-label="Close" className="text-fg-subtle hover:text-fg-2 shrink-0"><X className="w-5 h-5" /></button>
            )}
          </div>
          {!isEditing && (
            <div className="flex items-center gap-2">
              <StageBadge stage={lead.stage} />
              <PriorityBadge priority={lead.priority} />
              {lead.type && <span className="text-[10px] text-fg-subtle">{lead.type}</span>}
            </div>
          )}
        </div>

        <div className="p-5 space-y-6">
          {/* ---------------------------------------------------------------- */}
          {/* Edit Form                                                         */}
          {/* ---------------------------------------------------------------- */}
          {isEditing && (
            <div className="space-y-5">
              {/* Name / Contact */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Business Name *</label>
                  <div className="flex gap-2">
                    <input className={inputClass} value={editForm.name} onChange={(e) => setField("name", e.target.value)} required />
                    <BusinessLookup name={editForm.name} city={editForm.city} onPick={setLookupPick} compact className="shrink-0" />
                  </div>
                  {lookupPick && (
                    <LookupMergePanel
                      className="mt-2"
                      current={editForm}
                      candidate={lookupPick}
                      onApply={applyLookup}
                      onCancel={() => setLookupPick(null)}
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Contact Name</label>
                  <input className={inputClass} value={editForm.contact} onChange={(e) => setField("contact", e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Owner</label>
                  <input className={inputClass} value={editForm.owner} onChange={(e) => setField("owner", e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Phone</label>
                  <input className={inputClass} value={editForm.phone} onChange={(e) => setField("phone", e.target.value)} placeholder="(555) 123-4567" />
                </div>
              </div>
              <div>
                <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Email</label>
                <input className={inputClass} type="email" value={editForm.email} onChange={(e) => setField("email", e.target.value)} />
              </div>

              {/* Address */}
              <div>
                <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Address</label>
                <AddressInput
                  className={inputClass}
                  value={editForm.address}
                  onChange={(v) => setField("address", v)}
                  onSelect={(s) => {
                    setEditForm((f) => ({
                      ...f,
                      address: s.street,
                      city: s.city || f.city,
                      state: s.state || f.state,
                      zip: s.zip || f.zip,
                    }));
                  }}
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">City</label>
                  <input className={inputClass} value={editForm.city} onChange={(e) => setField("city", e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">State</label>
                  <input className={inputClass} value={editForm.state} onChange={(e) => setField("state", e.target.value)} maxLength={2} />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Zip</label>
                  <input className={inputClass} value={editForm.zip} onChange={(e) => setField("zip", e.target.value)} />
                </div>
              </div>

              {/* Business info */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Type</label>
                  <select className={inputClass} value={editForm.type} onChange={(e) => setField("type", e.target.value)}>
                    {!(BUSINESS_SEGMENTS as readonly string[]).includes(editForm.type) && <option value={editForm.type}>{editForm.type || "Select…"}</option>}
                    {BUSINESS_SEGMENTS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Deal Value ($)</label>
                  <input className={inputClass} type="number" min={0} value={editForm.value || ""} onChange={(e) => setField("value", parseInt(e.target.value) || 0)} />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Monthly Recurring ($)</label>
                  <input className={inputClass} type="number" min={0} value={editForm.monthlyRecurring || ""} onChange={(e) => setField("monthlyRecurring", parseInt(e.target.value) || 0)} />
                </div>
              </div>

              {/* Pipeline */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Source</label>
                  <select className={`${inputClass} appearance-none`} value={editForm.source} onChange={(e) => setField("source", e.target.value)}>
                    {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Priority</label>
                  <select className={`${inputClass} appearance-none`} value={editForm.priority} onChange={(e) => setField("priority", e.target.value)}>
                    <option value="hot">Hot</option>
                    <option value="warm">Warm</option>
                    <option value="cold">Cold</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Stage</label>
                  <select className={`${inputClass} appearance-none`} value={editForm.stage} onChange={(e) => setField("stage", e.target.value)}>
                    {ALL_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </div>
              </div>

              {/* Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Website</label>
                  <input className={inputClass} value={editForm.website} onChange={(e) => setField("website", e.target.value)} placeholder="https://..." />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Menu Link</label>
                  <input className={inputClass} value={editForm.menuLink} onChange={(e) => setField("menuLink", e.target.value)} placeholder="https://..." />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Referred By</label>
                <input className={inputClass} value={editForm.referredBy} onChange={(e) => setField("referredBy", e.target.value)} />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Follow-up Date</label>
                  <input className={inputClass} type="date" value={editForm.followUpDate} onChange={(e) => setField("followUpDate", e.target.value)} />
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Last Contact</label>
                  <input className={inputClass} type="date" value={editForm.lastContact} onChange={(e) => setField("lastContact", e.target.value)} />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Notes</label>
                <textarea
                  className={`${inputClass} resize-none h-24`}
                  value={editForm.notes}
                  onChange={(e) => setField("notes", e.target.value)}
                />
              </div>

              {/* Save / Cancel footer */}
              <div className="flex justify-end gap-3 pt-2 border-t border-line">
                <button
                  onClick={() => setIsEditing(false)}
                  className="px-4 py-2 text-[12px] text-fg-muted hover:text-fg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveEdit}
                  className="px-5 py-2 bg-accent hover:bg-accent-strong text-accent-on text-[12px] font-medium rounded-lg transition-colors"
                >
                  Save Changes
                </button>
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------------- */}
          {/* Read-only detail sections (hidden while editing)                 */}
          {/* ---------------------------------------------------------------- */}
          {!isEditing && <>

          {/* Contact Info */}
          <section>
            <h3 className={sectionTitle}>Contact Info</h3>
            <div className="space-y-2">
              {lead.contact && (
                <div className="flex items-center gap-2 text-[12px] text-fg-2">
                  <Users className="w-3.5 h-3.5 text-fg-subtle" />
                  <span>{lead.contact}</span>
                  {lead.owner && <span className="text-fg-subtle">/ Owner: {lead.owner}</span>}
                </div>
              )}
              {lead.phone && (
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => { quickLogActivity("call", `Called ${lead.phone}`); window.location.href = `tel:${lead.phone}`; }}
                    className="flex items-center gap-2 text-[12px] text-accent-fg hover:text-accent-fg"
                  >
                    <Phone className="w-3.5 h-3.5" />{lead.phone}
                  </button>
                  <button
                    onClick={() => { quickLogActivity("sms", `Texted ${lead.phone}`); window.location.href = `sms:${lead.phone}`; }}
                    className="flex items-center gap-1.5 text-[11px] text-alt-fg hover:text-alt-fg px-2 py-0.5 bg-alt-soft rounded border border-alt/20"
                  >
                    <MessageSquare className="w-3 h-3" />Text
                  </button>
                </div>
              )}
              {lead.email && (
                <div className="flex items-center gap-3 flex-wrap">
                  <a
                    href={`mailto:${lead.email}`}
                    className="flex items-center gap-2 text-[12px] text-accent-fg hover:text-accent-fg"
                  >
                    <Mail className="w-3.5 h-3.5" />{lead.email}
                  </a>
                </div>
              )}

              {(lead.address || lead.city) && (
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2 text-[12px] text-fg-2">
                    <MapPin className="w-3.5 h-3.5 text-fg-subtle" />
                    <span>{[lead.address, lead.city, lead.state, lead.zip].filter(Boolean).join(", ")}</span>
                  </div>
                  {lead.address && (
                    <a
                      href={mapsNavUrl([lead.address, lead.city, lead.state].filter(Boolean).join(", "))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-[11px] text-ok-fg hover:text-ok-fg px-2 py-0.5 bg-ok-soft rounded border border-ok/20 shrink-0"
                    >
                      <Navigation className="w-3 h-3" />Nav
                    </a>
                  )}
                </div>
              )}
              {lead.website && (
                <a href={lead.website} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-[12px] text-accent-fg hover:text-accent-fg">
                  <Globe className="w-3.5 h-3.5" />{lead.website}<ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </section>

          {/* Deal Info */}
          <section>
            <h3 className={sectionTitle}>Deal Info</h3>
            <div className="grid grid-cols-2 gap-3">
              {feature("deal_info_tags") && <>
              <div className="bg-page border border-line rounded-lg p-3">
                <p className="text-[10px] text-fg-subtle mb-0.5">Deal Value</p>
                <p className="text-[15px] font-semibold text-ok-fg">{lead.value > 0 ? formatCurrency(lead.value) : "-"}</p>
              </div>
              <div className="bg-page border border-line rounded-lg p-3">
                <p className="text-[10px] text-fg-subtle mb-0.5">Monthly Recurring</p>
                <p className="text-[15px] font-semibold text-ok-fg">{lead.monthlyRecurring > 0 ? formatCurrency(lead.monthlyRecurring) : "-"}</p>
              </div>
              </>}
              <div className="bg-page border border-line rounded-lg p-3">
                <p className="text-[10px] text-fg-subtle mb-0.5">Quote</p>
                <p className="text-[15px] font-semibold text-ok-fg">{lead.quoteAmount != null ? formatCurrency(lead.quoteAmount) : "-"}</p>
              </div>
              <div className="bg-page border border-line rounded-lg p-3">
                <p className="text-[10px] text-fg-subtle mb-0.5">Segment</p>
                <p className="text-[13px] font-medium text-fg">{lead.type || "-"}</p>
              </div>
            </div>
            {lead.source && (
              <p className="text-[11px] text-fg-subtle mt-2">Source: <span className="text-fg-muted">{lead.source}</span></p>
            )}
            {lead.referredBy && (
              <p className="text-[11px] text-fg-subtle mt-1">Referred by: <span className="text-fg-muted">{lead.referredBy}</span></p>
            )}
          </section>

          <FixesQuote
            key={lead.id}
            lead={lead}
            inputClass={inputClass}
            sectionTitle={sectionTitle}
            onSave={(updates) => dispatch({ type: "UPDATE_LEAD", id: lead.id, updates })}
          />

          {/* Stage buttons */}
          <section>
            <h3 className={sectionTitle}>Move Stage</h3>
            <div className="flex flex-wrap gap-1.5">
              {ALL_STAGES.map((s) => (
                <button
                  key={s.key}
                  onClick={() => handleStageChange(s.key)}
                  className={`px-3 py-1.5 rounded text-[11px] font-medium transition-colors border ${
                    lead.stage === s.key
                      ? `${s.bg} text-fg-strong border-transparent`
                      : "bg-page border-line text-fg-muted hover:border-accent/40 hover:text-fg"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </section>

          {/* Follow-ups */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className={sectionTitle + " mb-0"}>Follow-ups</h3>
              <button
                onClick={() => setShowFuForm(!showFuForm)}
                className="text-[10px] text-accent-fg hover:text-accent-fg flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>

            {showFuForm && (
              <div className="bg-page border border-line rounded-lg p-3 mb-3 space-y-2">
                <input type="date" className={inputClass} value={fuDate} onChange={(e) => setFuDate(e.target.value)} />
                <input className={inputClass} value={fuNote} onChange={(e) => setFuNote(e.target.value)} placeholder="Follow-up note..." />
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowFuForm(false)} className="text-[11px] text-fg-subtle hover:text-fg-2">Cancel</button>
                  <button onClick={handleAddFollowUp} className="px-3 py-1 bg-accent text-accent-on text-[11px] rounded hover:bg-accent/80">Save</button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {lead.followUps.length === 0 && (
                <p className="text-[11px] text-fg-subtle py-2">No follow-ups scheduled</p>
              )}
              {lead.followUps.map((fu) => {
                const overdue = !fu.completed && isOverdue(fu.date);
                return (
                  <div key={fu.id} className={`flex items-start gap-2 p-2 rounded-lg border ${overdue ? "border-danger/30 bg-danger-soft" : "border-line bg-page"}`}>
                    <button
                      onClick={() => !fu.completed && handleCompleteFollowUp(fu.id)}
                      className={`mt-0.5 shrink-0 ${fu.completed ? "text-ok-fg" : overdue ? "text-danger-fg" : "text-fg-subtle hover:text-fg-muted"}`}
                    >
                      {fu.completed ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`text-[11px] font-medium ${fu.completed ? "text-fg-subtle line-through" : overdue ? "text-danger-fg" : "text-fg-2"}`}>
                          {formatDate(fu.date)}
                        </span>
                        {overdue && <span className="text-[9px] text-danger-fg font-medium">OVERDUE</span>}
                      </div>
                      {fu.note && <p className={`text-[11px] mt-0.5 ${fu.completed ? "text-fg-subtle" : "text-fg-muted"}`}>{fu.note}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Activity Timeline */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className={sectionTitle + " mb-0"}>Activity</h3>
              <button
                onClick={() => setShowActivityForm(!showActivityForm)}
                className="text-[10px] text-accent-fg hover:text-accent-fg flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Log
              </button>
            </div>

            {showActivityForm && (
              <div className="bg-page border border-line rounded-lg p-3 mb-3 space-y-2">
                <select
                  className={inputClass}
                  value={activityType}
                  onChange={(e) => setActivityType(e.target.value as ActivityType)}
                >
                  {ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{ACTIVITY_LABELS[t]}</option>)}
                </select>
                <input
                  className={inputClass}
                  value={activityText}
                  onChange={(e) => setActivityText(e.target.value)}
                  placeholder="What happened?"
                  onKeyDown={(e) => e.key === "Enter" && handleAddActivity()}
                />
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowActivityForm(false)} className="text-[11px] text-fg-subtle hover:text-fg-2">Cancel</button>
                  <button onClick={handleAddActivity} className="px-3 py-1 bg-accent text-accent-on text-[11px] rounded hover:bg-accent/80">Log</button>
                </div>
              </div>
            )}

            <div className="space-y-1">
              {lead.activities.length === 0 && (
                <p className="text-[11px] text-fg-subtle py-2">No activity yet</p>
              )}
              {lead.activities.slice(0, 20).map((act) => {
                const Icon = ACTIVITY_ICONS[act.type] || StickyNote;
                return (
                  <div key={act.id} className="flex items-start gap-2.5 py-2 border-b border-line last:border-0">
                    <div className="mt-0.5 w-6 h-6 rounded-full bg-page border border-line flex items-center justify-center shrink-0">
                      <Icon className="w-3 h-3 text-fg-subtle" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] text-fg-2">{act.text}</p>
                      <p className="text-[10px] text-fg-subtle mt-0.5">{formatDateTime(act.timestamp)}</p>
                    </div>
                  </div>
                );
              })}
              {lead.activities.length > 20 && (
                <p className="text-[10px] text-fg-subtle text-center py-1">+ {lead.activities.length - 20} more</p>
              )}
            </div>
          </section>

          {/* Storefront photos + voice memos */}
          <LeadMediaSection leadId={lead.id} className={sectionTitle} />

          {/* Notes */}
          <section>
            <h3 className={sectionTitle}>Notes</h3>
            <textarea
              className={`${inputClass} resize-none h-24`}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={handleSaveNotes}
              placeholder="Add notes about this lead..."
            />
          </section>

          {/* Tags */}
          {feature("deal_info_tags") && <section>
            <h3 className={sectionTitle}>Tags</h3>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {lead.tags.length === 0 && <span className="text-[11px] text-fg-subtle">No tags</span>}
              {lead.tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 bg-accent-soft border border-accent/20 text-accent-fg text-[10px] rounded-full">
                  <Tag className="w-2.5 h-2.5" />
                  {tag}
                  <button onClick={() => handleRemoveTag(tag)} className="hover:text-danger-fg ml-0.5"><X className="w-2.5 h-2.5" /></button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                className={`${inputClass} flex-1`}
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="Add tag..."
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), handleAddTag())}
              />
              <button onClick={handleAddTag} className="px-3 py-1 bg-page border border-line text-[11px] text-fg-muted rounded hover:border-accent/40">Add</button>
            </div>
          </section>}

          {/* Delete */}
          <section className="pt-4 border-t border-line">
            {!showDeleteConfirm ? (
              <button onClick={() => setShowDeleteConfirm(true)} className="flex items-center gap-2 text-[12px] text-danger-fg hover:text-danger-fg transition-colors">
                <Trash2 className="w-3.5 h-3.5" /> Delete Lead
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <span className="text-[12px] text-danger-fg">Delete permanently?</span>
                <button onClick={handleDelete} className="px-3 py-1 bg-danger-soft border border-danger/30 text-danger-fg text-[11px] rounded hover:bg-danger/30">Confirm</button>
                <button onClick={() => setShowDeleteConfirm(false)} className="text-[11px] text-fg-subtle hover:text-fg-2">Cancel</button>
              </div>
            )}
          </section>


          {/* Demote to Canvass (custom_demo_demote) */}
          {feature("custom_demo_demote") && <section>
            {!showDemoteConfirm ? (
              <button
                onClick={() => setShowDemoteConfirm(true)}
                className="flex items-center gap-2 text-[12px] text-hot-fg hover:text-hot-fg transition-colors"
              >
                <ArrowDownCircle className="w-3.5 h-3.5" /> Demote to Canvass
              </button>
            ) : (
              <div className="bg-hot-soft border border-hot/20 rounded-lg p-3 space-y-3">
                <p className="text-[12px] text-hot-fg font-medium">Demote to canvass stop?</p>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Canvass Status</label>
                  <select
                    className={inputClass}
                    value={demoteStatus}
                    onChange={(e) => setDemoteStatus(e.target.value as CanvassStatus)}
                  >
                    {CANVASS_ACTIVE_STATUSES.map((s) => (
                      <option key={s} value={s}>{CANVASS_STATUS_LABELS[s]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1">Notes (optional)</label>
                  <input
                    className={inputClass}
                    value={demoteNotes}
                    onChange={(e) => setDemoteNotes(e.target.value)}
                    placeholder="Reason for demotion..."
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleDemote}
                    className="px-3 py-1 bg-hot-soft border border-hot/30 text-hot-fg text-[11px] rounded hover:bg-hot/30"
                  >
                    Confirm Demote
                  </button>
                  <button
                    onClick={() => setShowDemoteConfirm(false)}
                    className="text-[11px] text-fg-subtle hover:text-fg-2"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>}

          </>}
        </div>
      </div>
    </>
  );
}
