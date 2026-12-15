// Modal that converts a canvass stop into a pipeline lead, with optional prefilled fields.
import { useState } from "react";
import { X } from "lucide-react";
import AddressInput from "../components/ui/AddressInput";
import BusinessLookup, { type PlaceCandidate } from "../components/ui/BusinessLookup";
import LookupMergePanel, { type LookupPatch } from "../components/ui/LookupMergePanel";
import type { CanvassStop, Priority } from "../types/prospect";
import { BUSINESS_SEGMENTS } from "../types/prospect";
import { localTodayStr } from "../lib/date";

/**
 * Optional pre-fill for fields the `stop` cannot carry (contact name, the
 * Priority enum, follow-up date) or that an upstream source (e.g. transcript
 * extraction) wants to seed. Only provided keys override the defaults; existing
 * call sites that omit `prefill` are unaffected.
 */
export interface ConvertPrefill {
  contact?: string;
  /** Fixes offered on the visit (max 3), seeded into the lead's fixes. */
  fixes?: string[];
  priority?: Priority;
  followUpDate?: string;
  notes?: string;
}

export interface ConvertModalProps {
  stop: CanvassStop;
  onClose: () => void;
  onConvert: (data: Record<string, unknown>) => void;
  /** Title override — e.g. "New Lead from Transcript" for a synthesized stop. */
  title?: string;
  prefill?: ConvertPrefill;
}

/** Confirm-and-edit dialog that turns a canvass stop into a lead. */
export default function ConvertModal({ stop, onClose, onConvert, title, prefill }: ConvertModalProps) {
  const today = localTodayStr();
  const [form, setForm] = useState({
    name: stop.name,
    contact: prefill?.contact ?? "",
    phone: stop.phone,
    email: stop.email,
    address: stop.address,
    city: stop.city,
    state: stop.state,
    zip: stop.zip,
    type: "Restaurant" as string,
    value: 0,
    monthlyRecurring: 0,
    source: "Canvass",
    priority: (prefill?.priority ?? "warm") as Priority,
    stage: "new" as const,
    notes: prefill?.notes ? (stop.notes ? `${stop.notes}\n\n${prefill.notes}` : prefill.notes) : stop.notes,
    fixes: (prefill?.fixes ?? []).slice(0, 3),
    website: stop.website,
    menuLink: "",
    owner: "",
    followUpDate: prefill?.followUpDate ?? "",
    lastContact: today,
    lostReason: "",
    referredBy: "",
    tags: [] as string[],
  });

  const set = (k: string, v: unknown) => setForm((p) => ({ ...p, [k]: v }));

  // Lookup is only offered when the stop arrived without an address (e.g. a
  // transcript-synthesized stop); a canvassed stop already carries its data.
  const showLookup = !stop.address.trim();
  // Lookup candidate awaiting review; applied field-by-field via the merge panel.
  const [lookupPick, setLookupPick] = useState<PlaceCandidate | null>(null);
  const applyLookup = (patch: LookupPatch) => {
    setForm((p) => ({ ...p, ...patch }));
    setLookupPick(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm">
      <div className="bg-surface border border-line w-full max-h-full sm:max-w-lg sm:max-h-[85vh] sm:rounded-xl overflow-y-auto p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-fg-strong">{title ?? "Convert to Lead"}</h3>
          <button onClick={onClose} className="text-fg-subtle hover:text-fg-2">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3">
          {showLookup ? (
            <div>
              <label className="block text-xs text-fg-subtle mb-1">Business Name</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  className="flex-1 min-w-0 bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
                />
                <BusinessLookup name={form.name} city={form.city} onPick={setLookupPick} className="shrink-0" />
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
          ) : (
            <Field label="Business Name" value={form.name} onChange={(v) => set("name", v)} />
          )}
          <Field label="Contact Name" value={form.contact} onChange={(v) => set("contact", v)} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Phone" value={form.phone} onChange={(v) => set("phone", v)} />
            <Field label="Email" value={form.email} onChange={(v) => set("email", v)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Address</label>
            <AddressInput
              className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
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
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="City" value={form.city} onChange={(v) => set("city", v)} />
            <Field label="State" value={form.state} onChange={(v) => set("state", v)} />
            <Field label="Zip" value={form.zip} onChange={(v) => set("zip", v)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-fg-subtle mb-1">Type</label>
              <select
                value={form.type}
                onChange={(e) => set("type", e.target.value)}
                className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg"
              >
                {BUSINESS_SEGMENTS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Deal Value ($)" value={form.value ? String(form.value) : ""} onChange={(v) => set("value", parseInt(v) || 0)} type="number" />
            <div>
              <label className="block text-xs text-fg-subtle mb-1">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => set("priority", e.target.value)}
                className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg"
              >
                <option value="hot">Hot</option>
                <option value="warm">Warm</option>
                <option value="cold">Cold</option>
              </select>
            </div>
          </div>
          <Field label="Website" value={form.website} onChange={(v) => set("website", v)} />
          <div>
            <label className="block text-xs text-fg-subtle mb-1">
              Follow-up Date <span className="text-fg-subtle">(optional)</span>
            </label>
            <input
              type="date"
              value={form.followUpDate}
              min={today}
              onChange={(e) => set("followUpDate", e.target.value)}
              className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg"
            />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Notes</label>
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg resize-none"
            />
          </div>
        </div>

        <div className="flex justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => onConvert(form as unknown as Record<string, unknown>)}
            className="px-4 py-2 text-sm bg-ok hover:bg-ok-strong text-ok-on rounded-lg transition-colors"
          >
            Convert to Lead
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-xs text-fg-subtle mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle"
      />
    </div>
  );
}
