// What a resolved visit (voice memo / Plaud draft / pasted transcript) writes
// onto a canvass stop beyond the note. Without this, Inbox-resolved
// new stops landed with no address/phone/GPS, status not_visited, empty
// notes_log and no Square flag, and had to be repaired by hand. Pure → unit-tested.

import { nameSimilarity, type PlaceCandidate } from "./placeLookup";
import { haversine } from "./clustering";
import type { CanvassStatus, CanvassStop, DbRecord } from "../types/prospect";

/** Visit outcomes the review offers; the rep was there, so never not_visited. */
export const VISIT_STATUSES: CanvassStatus[] = [
  "come_back", "dmu_unavailable", "dropped_folder", "not_interested", "no_answer", "already_customer",
];
/** Status a stop gets when a visit is applied without an explicit outcome. */
export const DEFAULT_VISIT_STATUS: CanvassStatus = "come_back";

/** Status a review should default to for a stop currently at `current`. */
export function defaultVisitStatus(current?: CanvassStatus): CanvassStatus {
  return !current || current === "not_visited" ? DEFAULT_VISIT_STATUS : current;
}

/**
 * The text-search hit worth filling a NEW stop from: the best name match
 * (similarity ≥ 0.6) — never a different business that merely ranks first.
 */
export function pickPlaceByName(name: string, cands: PlaceCandidate[]): PlaceCandidate | null {
  let best: PlaceCandidate | null = null;
  let bestSim = 0;
  for (const c of cands) {
    const sim = nameSimilarity(name, c.name);
    if (sim > bestSim) { best = c; bestSim = sim; }
  }
  return bestSim >= 0.6 ? best : null;
}

/** Same as the ADD_STOP reducer's GPS dedup radius (50 ft). */
export const ADD_STOP_DEDUP_MI = 50 / 5280;

/**
 * The same-date stop the ADD_STOP reducer would silently dedup a new stop
 * against, or null. Callers must check BEFORE dispatching — a skipped add
 * would leave the follow-up status/note/media pointing at a ghost id.
 */
export function addStopCollision<T extends { date: string; lat?: number | null; lng?: number | null }>(
  stops: readonly T[],
  date: string,
  lat: number | undefined | null,
  lng: number | undefined | null,
): T | null {
  if (lat == null || lng == null) return null;
  return stops.find((s) =>
    s.date === date && s.lat != null && s.lng != null &&
    haversine(s.lat, s.lng, lat, lng) <= ADD_STOP_DEDUP_MI) ?? null;
}

/** A database record as a place candidate (its id IS the Google place_id). */
export function dbRecordToPlace(r: DbRecord): PlaceCandidate {
  return {
    source: "google",
    name: r.businessName,
    street: r.address,
    city: r.city,
    state: "",
    zip: r.zip,
    phone: r.verifiedPhone || r.scrapedPhone,
    website: r.website,
    placeId: r.id,
    lat: r.lat || undefined,
    lng: r.lng || undefined,
  };
}

/** Where a place picked in the review pane's search should land. */
export type PlacePickTarget<S> =
  | { kind: "stop"; stop: S }
  | { kind: "new"; place: PlaceCandidate; dbId: string };

/**
 * Route a picked place (Google hit or database record) to the record it
 * already is, else to a new stop linked to its database row. Order: a stop
 * already linked to that place_id → a stop within 50 ft with a similar name
 * (any date) → a coord-less stop with a near-identical name (memo-made bare
 * stops) → new. Pure → unit-tested.
 */
export function resolvePlacePick<S extends { name: string; fromDbId: string; placeId?: string; lat?: number | null; lng?: number | null }>(
  place: PlaceCandidate,
  stops: readonly S[],
  dbRecords: readonly { id: string }[],
): PlacePickTarget<S> {
  const pid = place.placeId;
  const byId = pid ? stops.find((s) => s.fromDbId === pid || s.placeId === pid) : undefined;
  if (byId) return { kind: "stop", stop: byId };
  if (place.lat != null && place.lng != null) {
    const near = stops.find((s) =>
      s.lat != null && s.lng != null &&
      haversine(s.lat, s.lng, place.lat!, place.lng!) <= ADD_STOP_DEDUP_MI &&
      nameSimilarity(s.name, place.name) >= 0.6);
    if (near) return { kind: "stop", stop: near };
  }
  const bare = stops.find((s) => (s.lat == null || s.lng == null) && nameSimilarity(s.name, place.name) >= 0.85);
  if (bare) return { kind: "stop", stop: bare };
  const dbId = pid && dbRecords.some((r) => r.id === pid) ? pid : "";
  return { kind: "new", place, dbId };
}

/** Empty-only fill of a stop from a linked place — never clobbers what the stop has. */
export function placeFill(stop: CanvassStop, place: PlaceCandidate, dbId: string): Partial<CanvassStop> {
  const out: Partial<CanvassStop> = {};
  if (!stop.address && place.street) out.address = place.street;
  if (!stop.city && place.city) out.city = place.city;
  if (!stop.state && place.state) out.state = place.state;
  if (!stop.zip && place.zip) out.zip = place.zip;
  if (!stop.phone && place.phone) out.phone = place.phone;
  if (!stop.website && place.website) out.website = place.website;
  if ((stop.lat == null || stop.lng == null) && place.lat != null && place.lng != null) {
    out.lat = place.lat;
    out.lng = place.lng;
  }
  if (!stop.fromDbId && dbId) out.fromDbId = dbId;
  if (!stop.placeId && place.placeId && place.source === "google") out.placeId = place.placeId;
  return out;
}
