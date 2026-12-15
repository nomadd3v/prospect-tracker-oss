// Diffing of a place-lookup candidate against an existing record, so the UI can offer per-field merge choices.
import type { PlaceCandidate } from "./placeLookup";

/** Fields a lookup candidate can propose. lat/lng only when the form carries them. */
export interface LookupPatch {
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  phone?: string;
  website?: string;
  type?: string;
  lat?: number;
  lng?: number;
}

export type MergeKey = keyof LookupPatch;

/** Shape of the form/lead the candidate is diffed against. */
export type MergeCurrent = {
  [K in MergeKey]?: LookupPatch[K] | null;
};

export interface MergeRow {
  key: MergeKey;
  label: string;
  /** Display string of what the form has now ("" when blank). */
  current: string;
  /** Display string of what the candidate proposes. */
  proposed: string;
  /** Typed value applied to the form when the row is checked. */
  value: LookupPatch[MergeKey];
  /** "fill" = current blank (checked by default); "replace" = differs (unchecked). */
  mode: "fill" | "replace";
}

const LABELS: Record<MergeKey, string> = {
  name: "Name",
  address: "Address",
  city: "City",
  state: "State",
  zip: "Zip",
  phone: "Phone",
  website: "Website",
  type: "Type",
  lat: "Latitude",
  lng: "Longitude",
};

const norm = (v: unknown) =>
  v == null ? "" : String(v).trim().replace(/\s+/g, " ").toLowerCase();
const digits = (v: unknown) => (v == null ? "" : String(v).replace(/\D/g, ""));
const coord = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v.toFixed(6) : "";

function display(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  return String(v).trim();
}

/**
 * Pure diff of a form/lead against a lookup candidate. Rows whose proposed
 * value equals the current one (whitespace/case-insensitive; phones compared
 * on digits) are omitted, as are candidate fields that are empty/null.
 * lat/lng rows are produced only when `current` carries those keys.
 */
export function diffCandidate(current: MergeCurrent, candidate: PlaceCandidate): MergeRow[] {
  const rows: MergeRow[] = [];

  const push = (key: MergeKey, value: LookupPatch[MergeKey], cur: string, prop: string) => {
    if (prop === "") return; // nothing proposed
    if (cur === prop) return; // already equal → hidden
    rows.push({
      key,
      label: LABELS[key],
      current: display(current[key]),
      proposed: display(value),
      value,
      mode: cur === "" ? "fill" : "replace",
    });
  };

  const text = (key: Exclude<MergeKey, "type" | "lat" | "lng" | "phone">, proposed: string) =>
    push(key, proposed.trim(), norm(current[key]), norm(proposed));

  text("name", candidate.name);
  text("address", candidate.street);
  text("city", candidate.city);
  text("state", candidate.state);
  text("zip", candidate.zip);
  push("phone", candidate.phone.trim(), digits(current.phone), digits(candidate.phone));
  text("website", candidate.website);

  if (candidate.type) {
    push("type", candidate.type, norm(current.type), norm(candidate.type));
  }

  if ("lat" in current && candidate.lat != null) {
    push("lat", candidate.lat, coord(current.lat), coord(candidate.lat));
  }
  if ("lng" in current && candidate.lng != null) {
    push("lng", candidate.lng, coord(current.lng), coord(candidate.lng));
  }

  return rows;
}
