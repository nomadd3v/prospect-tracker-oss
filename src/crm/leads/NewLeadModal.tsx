// New-lead modal shared by the field and desk Leads tabs.
import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { BUSINESS_SEGMENTS, type ProspectLead, type Priority, type Stage } from "../../types/prospect";
import AddressInput from "../../components/ui/AddressInput";
import BusinessLookup, { type PlaceCandidate } from "../../components/ui/BusinessLookup";
import LookupMergePanel, { type LookupPatch } from "../../components/ui/LookupMergePanel";
import { SOURCES, ALL_STAGES } from "./stageConfig";

// ---------------------------------------------------------------------------
// New Lead creation modal — shared by both Leads surfaces (used by both
// the field and desk tabs).
// ---------------------------------------------------------------------------

const emptyLead: Omit<ProspectLead, "id" | "activities" | "followUps" | "createdAt" | "updatedAt"> = {
  name: "", contact: "", phone: "", email: "", address: "", city: "", state: "", zip: "",
  type: "Restaurant", value: 0, monthlyRecurring: 0, source: "Walk-in",
  priority: "warm", stage: "new", notes: "", website: "", menuLink: "",
  owner: "", followUpDate: "", lastContact: "", lostReason: "", referredBy: "", tags: [],
};

/** Form modal that creates a lead. */
export function NewLeadModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (lead: Omit<ProspectLead, "id" | "activities" | "followUps" | "createdAt" | "updatedAt">) => void;
}) {
  const [form, setForm] = useState({ ...emptyLead });
  const [tagInput, setTagInput] = useState("");

  const set = (field: string, value: string | number) => setForm((f) => ({ ...f, [field]: value }));

  // Lookup candidate awaiting review; applied field-by-field via the merge panel.
  const [lookupPick, setLookupPick] = useState<PlaceCandidate | null>(null);
  const applyLookup = (patch: LookupPatch) => {
    setForm((f) => ({ ...f, ...patch }));
    setLookupPick(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const tags = tagInput.trim() ? tagInput.split(",").map((t) => t.trim()).filter(Boolean) : [];
    onSave({ ...form, tags });
  };

  const inputClass = "w-full bg-page border border-line rounded px-3 py-2 text-[12px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50 transition-colors";
  const labelClass = "block text-[10px] text-fg-subtle uppercase tracking-wider font-medium mb-1";
  const selectClass = `${inputClass} appearance-none`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-surface border border-line w-full max-h-full sm:max-w-2xl sm:max-h-[90vh] sm:rounded-xl overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-line sticky top-0 bg-surface z-10">
          <h2 className="text-[15px] font-semibold text-fg-strong">New Lead</h2>
          <button onClick={onClose} className="text-fg-subtle hover:text-fg-2"><X className="w-5 h-5" /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
          {/* Row 1: Core info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Business Name *</label>
              <div className="flex gap-2">
                <input className={inputClass} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Joe's BBQ" required />
                <BusinessLookup name={form.name} city={form.city} onPick={setLookupPick} compact className="shrink-0" />
              </div>
              {lookupPick && (
                <LookupMergePanel
                  className="mt-2"
                  current={form}
                  candidate={lookupPick}
                  onApply={applyLookup}
                  onCancel={() => setLookupPick(null)}
                />
              )}
            </div>
            <div>
              <label className={labelClass}>Contact Name</label>
              <input className={inputClass} value={form.contact} onChange={(e) => set("contact", e.target.value)} placeholder="Joe Smith" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Owner</label>
              <input className={inputClass} value={form.owner} onChange={(e) => set("owner", e.target.value)} placeholder="Owner name" />
            </div>
            <div>
              <label className={labelClass}>Phone</label>
              <input className={inputClass} value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="(555) 123-4567" />
            </div>
          </div>

          <div>
            <label className={labelClass}>Email</label>
            <input className={inputClass} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="joe@sample-bbq.example" />
          </div>

          {/* Address */}
          <div>
            <label className={labelClass}>Address</label>
            <AddressInput
              className={inputClass}
              value={form.address}
              onChange={(v) => set("address", v)}
              onSelect={(s) => {
                setForm((f) => ({
                  ...f,
                  address: s.street,
                  city: s.city || f.city,
                  state: s.state || f.state,
                  zip: s.zip || f.zip,
                }));
              }}
              placeholder="123 Main St"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>City</label>
              <input className={inputClass} value={form.city} onChange={(e) => set("city", e.target.value)} placeholder="Dallas" />
            </div>
            <div>
              <label className={labelClass}>State</label>
              <input className={inputClass} value={form.state} onChange={(e) => set("state", e.target.value)} placeholder="TX" maxLength={2} />
            </div>
            <div>
              <label className={labelClass}>Zip</label>
              <input className={inputClass} value={form.zip} onChange={(e) => set("zip", e.target.value)} placeholder="75001" />
            </div>
          </div>

          {/* Business info */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Business Type</label>
              <select className={selectClass} value={form.type} onChange={(e) => set("type", e.target.value)}>
                {BUSINESS_SEGMENTS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Deal Value ($)</label>
              <input className={inputClass} type="number" min={0} value={form.value || ""} onChange={(e) => set("value", parseInt(e.target.value) || 0)} placeholder="5000" />
            </div>
            <div>
              <label className={labelClass}>Monthly Recurring ($)</label>
              <input className={inputClass} type="number" min={0} value={form.monthlyRecurring || ""} onChange={(e) => set("monthlyRecurring", parseInt(e.target.value) || 0)} placeholder="150" />
            </div>
          </div>

          {/* Pipeline info */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Source</label>
              <select className={selectClass} value={form.source} onChange={(e) => set("source", e.target.value)}>
                {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Priority</label>
              <select className={selectClass} value={form.priority} onChange={(e) => set("priority", e.target.value as Priority)}>
                <option value="hot">Hot</option>
                <option value="warm">Warm</option>
                <option value="cold">Cold</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Stage</label>
              <select className={selectClass} value={form.stage} onChange={(e) => set("stage", e.target.value as Stage)}>
                {ALL_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>
          </div>

          {/* Links */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Website</label>
              <input className={inputClass} value={form.website} onChange={(e) => set("website", e.target.value)} placeholder="https://joes-bbq.com" />
            </div>
            <div>
              <label className={labelClass}>Menu Link</label>
              <input className={inputClass} value={form.menuLink} onChange={(e) => set("menuLink", e.target.value)} placeholder="https://..." />
            </div>
          </div>

          <div>
            <label className={labelClass}>Referred By</label>
            <input className={inputClass} value={form.referredBy} onChange={(e) => set("referredBy", e.target.value)} placeholder="Name or company" />
          </div>

          {/* Notes + Tags */}
          <div>
            <label className={labelClass}>Notes</label>
            <textarea className={`${inputClass} resize-none h-20`} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Initial notes about this lead..." />
          </div>

          <div>
            <label className={labelClass}>Tags (comma-separated)</label>
            <input className={inputClass} value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="downtown, high-value, chain" />
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-[12px] text-fg-muted hover:text-fg transition-colors">
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 bg-accent hover:bg-accent/80 text-accent-on text-[12px] font-medium rounded-lg transition-colors">
              Create Lead
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
