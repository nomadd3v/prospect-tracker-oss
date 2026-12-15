// Pure helper for CanvassCard's HoursChip, split from HoursChip.tsx
// per react-refresh/only-export-components, mirroring src/crm/settings/helpers.tsx.

/** Returns { label, isOpen } | null for the HoursChip. */
export function hoursChip(
  openTime: string | undefined,
  closeTime: string | undefined,
): { label: string; isOpen: boolean | null } | null {
  if (!openTime && !closeTime) return null;
  const label = (openTime || "?") + " – " + (closeTime || "?");
  if (!openTime || !closeTime) return { label, isOpen: null };

  const now = new Date();
  const toMin = (t: string) => {
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return parseInt(m[1]) * 60 + parseInt(m[2]);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const open = toMin(openTime);
  const close = toMin(closeTime);
  if (open === null || close === null) return { label, isOpen: null };
  return { label, isOpen: cur >= open && cur < close };
}
