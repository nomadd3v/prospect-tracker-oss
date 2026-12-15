// EditForm: stop edit form used by CanvassCard. Fully self-contained
// (local form state only; stop/onSave/onCancel passed as props).

import { useState, useCallback, useRef } from "react";
import { Loader2 } from "lucide-react";
import AddressInput from "../../components/ui/AddressInput";
import { geocode } from "../../lib/geocode";
import type { CanvassStop } from "../../types/prospect";

interface EditFormProps {
  stop: CanvassStop;
  onSave: (updates: Partial<CanvassStop>) => void;
  onCancel: () => void;
}

/** Inline form for editing a stop's contact and address fields. */
export default function EditForm({ stop, onSave, onCancel }: EditFormProps) {
  const [form, setForm] = useState<Partial<CanvassStop>>({
    name:        stop.name,
    address:     stop.address,
    city:        stop.city,
    state:       stop.state,
    zip:         stop.zip,
    phone:       stop.phone,
    email:       stop.email,
    website:     stop.website,
    menuLink:    stop.menuLink ?? "",
    openTime:    stop.openTime ?? "",
    closeTime:   stop.closeTime ?? "",
    followUpDate: stop.followUpDate ?? "",
    lastContact: stop.lastContact ?? "",
    date:        stop.date,
    grp:         stop.grp ?? "",
    notes:       "",
  });
  const [geocoding, setGeocoding] = useState(false);
  const [geocoded, setGeocoded] = useState(false);
  const geocodeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const set = <K extends keyof CanvassStop>(k: K, v: CanvassStop[K]) =>
    setForm((p) => ({ ...p, [k]: v }));

  const handleGeocode = useCallback(() => {
    const addr = [form.address, form.city, form.state, form.zip].filter(Boolean).join(", ");
    if (!addr) return;
    if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    geocodeTimer.current = setTimeout(async () => {
      setGeocoding(true);
      try {
        const result = await geocode(addr);
        if (result) {
          setForm((p) => ({ ...p, lat: result.lat, lng: result.lng }));
          setGeocoded(true);
        }
      } finally {
        setGeocoding(false);
      }
    }, 300);
  }, [form.address, form.city, form.state, form.zip]);

  function handleSave() {
    const updates: Partial<CanvassStop> = {
      name:        (form.name ?? "").trim() || stop.name,
      address:     (form.address ?? "").trim(),
      city:        (form.city ?? "").trim(),
      state:       (form.state ?? "").trim(),
      zip:         (form.zip ?? "").trim(),
      phone:       (form.phone ?? "").trim(),
      email:       (form.email ?? "").trim(),
      website:     (form.website ?? "").trim(),
      menuLink:    (form.menuLink ?? "").trim(),
      openTime:    (form.openTime ?? "").trim(),
      closeTime:   (form.closeTime ?? "").trim(),
      followUpDate: form.followUpDate ?? "",
      lastContact: form.lastContact ?? "",
      date:        (form.date ?? "") || stop.date,
      grp:         (form.grp ?? "").trim(),
    };
    if (form.lat !== undefined) { updates.lat = form.lat; updates.lng = form.lng; }
    onSave(updates);
  }

  const inputCls = "w-full bg-page border border-line rounded-lg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50";

  return (
    <div className="space-y-3 pt-2">
      <div className="grid grid-cols-1 gap-3">
        <div>
          <label className="block text-xs text-fg-subtle mb-1">Business Name</label>
          <input className={inputCls} value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Address</label>
            <AddressInput
              className={inputCls}
              value={form.address ?? ""}
              onChange={(v) => set("address", v)}
              onSelect={(s) => {
                setForm((f) => ({
                  ...f,
                  address: s.street,
                  city: s.city || f.city,
                  state: s.state || f.state,
                  zip: s.zip || f.zip,
                  lat: s.lat,
                  lng: s.lng,
                }));
              }}
            />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">City</label>
            <input className={inputCls} value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">State</label>
            <input className={inputCls} value={form.state ?? ""} onChange={(e) => set("state", e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Zip</label>
            <input className={inputCls} value={form.zip ?? ""} onChange={(e) => set("zip", e.target.value)} />
          </div>
        </div>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-xs text-fg-subtle mb-1">Geocode for routing</label>
            <button
              type="button"
              onClick={handleGeocode}
              disabled={geocoding || (!form.address && !form.city)}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-page border-line text-fg-2 hover:border-accent/40"
            >
              {geocoding ? <Loader2 size={12} className="animate-spin" /> : null}
              {geocoding ? "Geocoding…" : geocoded ? "✓ Geocoded" : "Geocode Address"}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Phone</label>
            <input type="tel" className={inputCls} value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Email</label>
            <input type="email" className={inputCls} value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Opens</label>
            <input type="time" className={inputCls} value={form.openTime ?? ""} onChange={(e) => set("openTime", e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Closes</label>
            <input type="time" className={inputCls} value={form.closeTime ?? ""} onChange={(e) => set("closeTime", e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Follow-up date</label>
            <input type="date" className={inputCls} value={form.followUpDate ?? ""} onChange={(e) => set("followUpDate", e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Date</label>
            <input type="date" className={inputCls} value={form.date ?? ""} onChange={(e) => set("date", e.target.value)} />
          </div>
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Last contact</label>
            <input type="date" className={inputCls} value={form.lastContact ?? ""} onChange={(e) => set("lastContact", e.target.value)} />
          </div>
        </div>
        <div>
          <label className="block text-xs text-fg-subtle mb-1">Website</label>
          <input type="url" className={inputCls} value={form.website ?? ""} onChange={(e) => set("website", e.target.value)} placeholder="https://…" />
        </div>
        <div>
          <label className="block text-xs text-fg-subtle mb-1">Menu link</label>
          <input type="url" className={inputCls} value={form.menuLink ?? ""} onChange={(e) => set("menuLink", e.target.value)} placeholder="https://…" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-fg-subtle mb-1">Group</label>
            <input className={inputCls} value={form.grp ?? ""} onChange={(e) => set("grp", e.target.value)} placeholder="e.g. ai-seed" />
          </div>
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <button
          onClick={handleSave}
          className="flex-1 py-2 text-xs font-medium bg-accent hover:bg-accent-strong text-accent-on rounded-lg transition-colors"
        >
          Save
        </button>
        <button
          onClick={onCancel}
          className="flex-1 py-2 text-xs text-fg-muted hover:text-fg bg-page border border-line rounded-lg transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
