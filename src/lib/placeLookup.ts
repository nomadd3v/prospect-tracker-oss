/**
 * Single-business place lookup for hand-entered stops / leads.
 *
 * Pluggable providers, tried in order:
 *   1. Google Places API (New) Text Search — when a key is configured
 *      (`VITE_GOOGLE_PLACES_KEY` build env, or localStorage `bb.googlePlacesKey`),
 *      called directly; or, with no key, via the prospect-tracker-api
 *      `/api/places/:op` proxy (base derived from `VITE_AI_RANK_URL`, gated by
 *      the rep's Supabase session bearer) so the APK never ships the key.
 *   2. Outscraper `/maps/search-v3` (sync, limit 3) — when its key is saved.
 *   3. Nominatim — no key; address + coords only, no phone/website.
 *
 * A configured provider that returns zero rows falls through to the next one,
 * so manual records get the richest data available on this device.
 */

import { proxyAuthHeaders } from "./proxyAuth";
import { API_ORIGIN } from "./apiBase";
import { loadOsApiKey } from "./outscraper";
import type { BusinessSegment } from "../types/prospect";

export type PlaceSource = "google" | "outscraper" | "nominatim";

export interface PlaceCandidate {
  source: PlaceSource;
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  website: string;
  type?: string | null;
  placeId?: string;
  lat?: number;
  lng?: number;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  /** Filled by lookupNearby: metres from the queried point. */
  distanceM?: number;
  /** Filled by lookupNearby when a hintName was given (0..1). */
  similarity?: number;
}

export interface LookupOptions {
  limit?: number;
  signal?: AbortSignal;
  /** Force a single provider (skips the key-based order). */
  provider?: PlaceSource;
  /** Bias Google Text Search toward a GPS fix (e.g. the rep's current
   * location). Ignored by Outscraper/Nominatim -- those providers have no
   * equivalent bias param in the shapes this module calls. */
  near?: { lat: number; lng: number };
}

export type PlaceLookupErrorCode = "bad_key" | "no_credits" | "http" | "network";

/** Thrown when a place provider fails (network, quota or bad response). */
export class PlaceLookupError extends Error {
  code: PlaceLookupErrorCode;
  status?: number;
  constructor(code: PlaceLookupErrorCode, message: string, status?: number) {
    super(message);
    this.name = "PlaceLookupError";
    this.code = code;
    this.status = status;
  }
}

const OS_API_BASE = "https://api.outscraper.cloud";
const GOOGLE_API_BASE = "https://places.googleapis.com/v1/places";
const GOOGLE_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.addressComponents,places.nationalPhoneNumber,places.websiteUri,places.primaryType,places.types,places.location,places.businessStatus,places.rating,places.userRatingCount";
const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";
// Same UA the geocode wrapper sends.
const NOMINATIM_UA = "BuildBridgeProspects/1.0";
const DEFAULT_LIMIT = 3;

// ---------------------------------------------------------------------------
// Google Places key (device-local, like the Outscraper key; env wins)
// ---------------------------------------------------------------------------

/** Local-storage key for a user-supplied Google Places key. */
export const LS_GOOGLE_KEY = "bb.googlePlacesKey";

function envGoogleKey(): string {
  try {
    const v = import.meta.env.VITE_GOOGLE_PLACES_KEY as unknown;
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}

/** True when the key comes from the build env (UI should show it as fixed). */
export function hasEnvGooglePlacesKey(): boolean {
  return envGoogleKey().length > 0;
}

/** Read the Google Places key (build env first, then local storage). */
export function loadGooglePlacesKey(): string {
  const env = envGoogleKey();
  if (env) return env;
  try {
    return (localStorage.getItem(LS_GOOGLE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

/** Save the Google Places key to local storage. */
export function saveGooglePlacesKey(key: string): void {
  const k = key.trim();
  if (k) localStorage.setItem(LS_GOOGLE_KEY, k);
  else localStorage.removeItem(LS_GOOGLE_KEY);
}

// ---------------------------------------------------------------------------
// Google Places proxy (prospect-tracker-api /api/places/:op) — used when no
// device-local key exists. Base URL is derived by stripping /api/rank off
// VITE_AI_RANK_URL.
// ---------------------------------------------------------------------------

type GoogleOp = "searchText" | "searchNearby";

// Static `import.meta.env.VITE_X` reads only. A dynamic `import.meta.env[name]`
// makes Vite inline the WHOLE env object into the bundle — every VITE_ var,
// including ones this module never uses (that is how VITE_INGEST_SECRET and
// other VITE_ secrets were leaking).
type EnvName = "VITE_AI_RANK_URL";

function envString(name: EnvName): string {
  // Read at call time (tests stub env per case), but only via static member
  // access so Vite inlines just this value.
  const v: unknown = name === "VITE_AI_RANK_URL" ? import.meta.env.VITE_AI_RANK_URL : undefined;
  return typeof v === "string" ? v.trim() : "";
}

/** Proxy base ("https://host") or "" when VITE_AI_RANK_URL is unset. */
function placesProxyBase(): string {
  // Server-side Google Places key is optional (GOOGLE_PLACES_KEY on Vercel).
  // Until it exists the proxy 503s, so the client only uses it when the build
  // says so (VITE_PLACES_PROXY=1) and otherwise falls through to free OSM.
  if (import.meta.env.VITE_PLACES_PROXY !== "1") return "";
  const rankUrl = envString("VITE_AI_RANK_URL") || `${API_ORIGIN}/api/rank`;
  return rankUrl.replace(/\/api\/rank\/?$/, "");
}

/** True when Google lookups can go through the API proxy. Auth is the rep's
 * Supabase session bearer (not a bundled shared
 * secret), attached per request; a signed-out call just 401s and the lookup
 * falls through to the next provider. */
export function hasGooglePlacesProxy(): boolean {
  return placesProxyBase().length > 0;
}

/** True when the Google provider is usable at all — a local key (direct call)
 * or the proxy. Direct key wins when both exist. */
export function hasGooglePlaces(): boolean {
  return loadGooglePlacesKey().length > 0 || hasGooglePlacesProxy();
}

/** POST to Google Places directly (key) or via the proxy (no key). */
async function googleFetch(op: GoogleOp, body: unknown, signal?: AbortSignal): Promise<Response> {
  const apiKey = loadGooglePlacesKey();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Goog-FieldMask": GOOGLE_FIELD_MASK,
  };
  let url: string;
  if (apiKey) {
    url = `${GOOGLE_API_BASE}:${op}`;
    headers["X-Goog-Api-Key"] = apiKey;
  } else {
    url = `${placesProxyBase()}/api/places/${op}`;
    Object.assign(headers, await proxyAuthHeaders());
  }
  return fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
}

// ---------------------------------------------------------------------------
// Business segment heuristic
// ---------------------------------------------------------------------------

/**
 * Map provider type / category strings (Outscraper `type`/`subtypes`, Google
 * `primaryType`/`types`) to one of the BUSINESS_SEGMENTS. Returns null when nothing
 * is provided at all (caller keeps its default).
 */
export function inferBusinessSegment(
  type: unknown,
  subtypes?: unknown,
): BusinessSegment | null {
  const parts: string[] = [];
  for (const v of [type, subtypes]) {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) parts.push(...v.map(String));
  }
  // Google types are snake_case ("beauty_salon"); normalise to words.
  const text = parts.join(", ").replace(/_/g, " ").toLowerCase().trim();
  if (!text) return null;
  if (/\b(restaurant|food\b|cafe|café|bakery|coffee|bar\b|brewery|pub\b|tavern|diner|pizza|grill|deli|bistro|catering|meal takeaway|ice cream|donut|bagel|sandwich|burger|fast food|takeout|take-out|drive-thru|hot dog|barbecue|bbq|steakhouse|seafood|sushi|taco)/.test(text)) return "Restaurant";
  if (/\b(church|chapel|ministry|cathedral|synagogue|mosque|temple|place of worship)/.test(text)) return "Church";
  if (/\b(salon\b|barber|hair|beauty|nail\b|spa\b|lash|tattoo|massage|cosmetic)/.test(text)) return "Salon / Beauty";
  if (/\b(landscap|lawn|tree service|garden|irrigation|nursery)/.test(text)) return "Landscaping";
  if (/\b(car repair|auto|mechanic|tire\b|body shop|car wash|transmission|oil change|collision)/.test(text)) return "Auto Repair";
  if (/\b(contractor|plumb|electric|roofing|hvac|heating|air conditioning|painter|painting|carpent|remodel|construction|handyman|flooring|pest control|pressure wash|cleaning)/.test(text)) return "Contractor / Trades";
  if (/\b(lawyer|attorney|law firm|accountant|accounting|insurance|real estate|financial|consult|dentist|doctor|clinic|veterinar|chiropract|notary|tax\b)/.test(text)) return "Professional Services";
  if (/\b(store|shop|boutique|retail|market|gift|florist|jewelry|clothing|furniture|hardware|supermarket|grocery)/.test(text)) return "Retail";
  return "Other";
}

// ---------------------------------------------------------------------------
// Address parsing
// ---------------------------------------------------------------------------

/** Parse a one-line "street, city, ST zip[, country]" address. */
export function parseOneLineAddress(full: string): {
  street: string;
  city: string;
  state: string;
  zip: string;
} {
  const out = { street: "", city: "", state: "", zip: "" };
  const parts = full
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return out;
  // Drop a trailing country token.
  const last = parts[parts.length - 1];
  if (/^(usa?|united states)$/i.test(last)) parts.pop();
  if (parts.length === 0) return out;

  // Find the "ST zip" segment scanning from the end.
  let stateZipIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = parts[i].match(/^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    if (m) {
      out.state = m[1].toUpperCase();
      out.zip = m[2];
      stateZipIdx = i;
      break;
    }
    const s = parts[i].match(/^([A-Za-z]{2})$/);
    if (s) {
      out.state = s[1].toUpperCase();
      stateZipIdx = i;
      break;
    }
  }
  if (stateZipIdx === -1) {
    // No recognizable state segment: treat first part as street, second as city.
    out.street = parts[0] ?? "";
    out.city = parts[1] ?? "";
    return out;
  }
  if (stateZipIdx >= 1) out.city = parts[stateZipIdx - 1];
  if (stateZipIdx >= 2) out.street = parts.slice(0, stateZipIdx - 1).join(", ");
  return out;
}

// ---------------------------------------------------------------------------
// US state name → abbreviation (Nominatim returns full names)
// ---------------------------------------------------------------------------

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS",
  kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA",
  michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND",
  ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "IL", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};

/** Convert a state name to its two-letter abbreviation (unknown names pass through). */
export function toStateAbbr(name: string): string {
  const t = name.trim();
  if (!t) return "";
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return US_STATES[t.toLowerCase()] ?? t;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

function str(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : undefined;
}

function throwForStatus(provider: string, status: number): never {
  if (status === 401 || status === 403) {
    throw new PlaceLookupError(
      "bad_key",
      `${provider} rejected the API key — check it in Settings.`,
      status,
    );
  }
  if (status === 402) {
    throw new PlaceLookupError("no_credits", `${provider} account is out of credits.`, status);
  }
  if (status === 429) {
    throw new PlaceLookupError("no_credits", `${provider} quota exceeded — try again later.`, status);
  }
  throw new PlaceLookupError("http", `${provider} lookup failed (HTTP ${status}).`, status);
}

// ---------------------------------------------------------------------------
// Google Places API (New) — Text Search
// ---------------------------------------------------------------------------

interface GoogleAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

export interface GooglePlace {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  addressComponents?: GoogleAddressComponent[];
  nationalPhoneNumber?: string;
  websiteUri?: string;
  primaryType?: string;
  types?: string[];
  location?: { latitude?: number; longitude?: number };
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
}

/** Map a Google Places result to a PlaceCandidate; null when unusable. */
export function googlePlaceToCandidate(place: GooglePlace): PlaceCandidate | null {
  const name = str(place.displayName?.text);
  if (!name) return null;

  let streetNumber = "";
  let route = "";
  let city = "";
  let state = "";
  let zip = "";
  for (const c of place.addressComponents ?? []) {
    const types = c.types ?? [];
    if (types.includes("street_number")) streetNumber = str(c.longText ?? c.shortText);
    else if (types.includes("route")) route = str(c.longText ?? c.shortText);
    else if (types.includes("locality")) city = str(c.longText ?? c.shortText);
    else if (!city && (types.includes("sublocality") || types.includes("postal_town"))) {
      city = str(c.longText ?? c.shortText);
    } else if (types.includes("administrative_area_level_1")) state = str(c.shortText ?? c.longText);
    else if (types.includes("postal_code")) zip = str(c.shortText ?? c.longText);
  }
  let street = [streetNumber, route].filter(Boolean).join(" ");
  if (!street && !city && !state && !zip && place.formattedAddress) {
    ({ street, city, state, zip } = parseOneLineAddress(place.formattedAddress));
  }

  return {
    source: "google",
    name,
    street,
    city,
    state: toStateAbbr(state),
    zip,
    phone: str(place.nationalPhoneNumber),
    website: str(place.websiteUri),
    type: inferBusinessSegment(place.primaryType, place.types),
    placeId: str(place.id) || undefined,
    lat: num(place.location?.latitude),
    lng: num(place.location?.longitude),
    businessStatus: str(place.businessStatus) || undefined,
    rating: num(place.rating),
    userRatingCount: num(place.userRatingCount),
  };
}

async function lookupGoogle(
  query: string,
  limit: number,
  signal?: AbortSignal,
  near?: { lat: number; lng: number },
): Promise<PlaceCandidate[]> {
  const res = await googleFetch(
    "searchText",
    {
      textQuery: query,
      maxResultCount: limit,
      regionCode: "US",
      ...(near
        ? {
            locationBias: {
              circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 8000 },
            },
          }
        : {}),
    },
    signal,
  );
  if (!res.ok) throwForStatus("Google Places", res.status);
  const body = (await res.json()) as { places?: GooglePlace[] };
  return (body.places ?? [])
    .map(googlePlaceToCandidate)
    .filter((c): c is PlaceCandidate => c !== null)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Outscraper
// ---------------------------------------------------------------------------

/** Flatten `{ data: [[row…]] }` (one array per query) or `{ data: [row…] }`. */
export function extractOutscraperRows(body: unknown): Row[] {
  const data = (body as { data?: unknown })?.data ?? body;
  if (!Array.isArray(data)) return [];
  const rows: Row[] = [];
  for (const item of data) {
    if (Array.isArray(item)) {
      for (const r of item) if (r && typeof r === "object") rows.push(r as Row);
    } else if (item && typeof item === "object") {
      rows.push(item as Row);
    }
  }
  return rows;
}

/** Map a scraper row to a PlaceCandidate; null when unusable. */
export function outscraperRowToCandidate(row: Row): PlaceCandidate | null {
  const name = str(row.name ?? row.title);
  if (!name) return null;

  let street = str(row.street);
  let city = str(row.city);
  let state = str(row.state ?? row.us_state);
  let zip = str(row.postal_code ?? row.zip);
  if (!street && !city && !state && !zip) {
    const full = str(row.full_address ?? row.address);
    if (full) ({ street, city, state, zip } = parseOneLineAddress(full));
  } else if (!street) {
    // Partial fields — recover the street line from full_address if present.
    const full = str(row.full_address ?? row.address);
    if (full) street = parseOneLineAddress(full).street;
  }

  return {
    source: "outscraper",
    name,
    street,
    city,
    state: toStateAbbr(state),
    zip,
    phone: str(row.phone ?? row.phone_number),
    website: str(row.site ?? row.website),
    type: inferBusinessSegment(row.type ?? row.category, row.subtypes),
    placeId: str(row.place_id ?? row.google_id) || undefined,
    lat: num(row.latitude),
    lng: num(row.longitude),
    businessStatus: str(row.business_status) || undefined,
    rating: num(row.rating),
    userRatingCount: num(row.reviews ?? row.reviews_count),
  };
}

const OS_POLL_MS = 2_500;
const OS_POLL_MAX_MS = 45_000;

async function pollOutscraperTask(
  taskId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const deadline = Date.now() + OS_POLL_MAX_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, OS_POLL_MS));
    if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const res = await fetch(`${OS_API_BASE}/requests/${taskId}`, {
      headers: { "X-API-KEY": apiKey },
      signal,
    });
    if (!res.ok) throwForStatus("Outscraper", res.status);
    const body = (await res.json()) as { status?: string; data?: unknown; error?: string };
    if (body.status === "Pending") continue;
    if (body.status === "Error") throw new PlaceLookupError("http", body.error ?? "Outscraper task failed");
    return body;
  }
  throw new PlaceLookupError("http", "Outscraper took too long — try again");
}

async function lookupOutscraper(
  query: string,
  apiKey: string,
  limit: number,
  signal?: AbortSignal,
): Promise<PlaceCandidate[]> {
  const params = new URLSearchParams({
    query,
    limit: String(limit),
    async: "false",
    language: "en",
    region: "US",
  });
  const res = await fetch(`${OS_API_BASE}/maps/search-v3?${params}`, {
    headers: { "X-API-KEY": apiKey },
    signal,
  });
  if (!res.ok) throwForStatus("Outscraper", res.status);
  let body: unknown = await res.json();
  // Outscraper may decline to answer synchronously and hand back a task
  // ({id, status: "Pending"}) — poll it for a bounded time.
  const pending = body as { id?: string; status?: string; data?: unknown };
  if (pending && typeof pending.id === "string" && pending.data == null) {
    body = await pollOutscraperTask(pending.id, apiKey, signal);
  }
  return extractOutscraperRows(body)
    .map(outscraperRowToCandidate)
    .filter((c): c is PlaceCandidate => c !== null)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Nominatim fallback
// ---------------------------------------------------------------------------

interface NominatimHit {
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string>;
}

/** Map an OpenStreetMap search hit to a PlaceCandidate; null when unusable. */
export function nominatimHitToCandidate(hit: NominatimHit): PlaceCandidate | null {
  const a = hit.address ?? {};
  const name = str(hit.name || a.amenity || a.shop || (hit.display_name ?? "").split(",")[0]);
  if (!name) return null;
  const street = [a.house_number, a.road].filter(Boolean).join(" ").trim();
  const city = str(a.city || a.town || a.village || a.hamlet || a.municipality || a.county);
  return {
    source: "nominatim",
    name,
    street,
    city,
    state: toStateAbbr(str(a.state)),
    zip: str(a.postcode),
    phone: "",
    website: "",
    type: null,
    lat: num(hit.lat),
    lng: num(hit.lon),
  };
}

async function lookupNominatim(
  query: string,
  limit: number,
  signal?: AbortSignal,
): Promise<PlaceCandidate[]> {
  const params = new URLSearchParams({
    q: query,
    format: "json",
    addressdetails: "1",
    limit: String(limit),
    countrycodes: "us",
  });
  const res = await fetch(`${NOMINATIM_BASE}/search?${params}`, {
    headers: { "User-Agent": NOMINATIM_UA },
    signal,
  });
  if (!res.ok) throwForStatus("Address", res.status);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) return [];
  return (body as NominatimHit[])
    .map(nominatimHitToCandidate)
    .filter((c): c is PlaceCandidate => c !== null)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/** Providers available on this device, in the order lookupPlace will try them. */
export function availableProviders(): PlaceSource[] {
  const order: PlaceSource[] = [];
  if (hasGooglePlaces()) order.push("google");
  if (loadOsApiKey().trim()) order.push("outscraper");
  order.push("nominatim");
  return order;
}

/** Search for places by free text, trying Google (direct or proxied), then the scraper, then OpenStreetMap. */
export async function lookupPlace(
  query: string,
  opts: LookupOptions = {},
): Promise<PlaceCandidate[]> {
  const q = query.trim();
  if (!q) return [];
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const order = opts.provider ? [opts.provider] : availableProviders();

  let hits: PlaceCandidate[] = [];
  for (const provider of order) {
    if (provider === "google") {
      hits = await lookupGoogle(q, limit, opts.signal, opts.near);
    } else if (provider === "outscraper") {
      hits = await lookupOutscraper(q, loadOsApiKey().trim(), limit, opts.signal);
    } else {
      hits = await lookupNominatim(q, limit, opts.signal);
    }
    if (hits.length > 0) return hits;
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Nearby lookup — "where was I parked?" for GPS-located Plaud drafts
// ---------------------------------------------------------------------------

export interface NearbyOptions {
  /** Search radius in metres (default 120). */
  radiusM?: number;
  /** Business name from the transcript; drives similarity ranking. */
  hintName?: string;
  signal?: AbortSignal;
}

const NAME_STOPWORDS = new Set(["the", "a", "an", "and", "of", "restaurant", "grill", "llc", "inc"]);

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function dice<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}

function bigrams(s: string): Set<string> {
  const t = s.replace(/\s+/g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

/**
 * 0..1 similarity between two business names: the better of token-set Dice
 * (after dropping filler words) and character-bigram Dice (tolerates
 * "Joe's" vs "Joes", "BBQ" vs "Bar-B-Q"-ish spelling drift).
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(" ").filter((w) => !NAME_STOPWORDS.has(w)));
  const tb = new Set(nb.split(" ").filter((w) => !NAME_STOPWORDS.has(w)));
  const tokenScore = ta.size && tb.size ? dice(ta, tb) : 0;
  const bigramScore = dice(bigrams(na), bigrams(nb));
  return Math.max(tokenScore, bigramScore);
}

/** Attach distance/similarity and sort: similarity desc (if hinted), then distance asc. */
export function rankNearby(
  cands: PlaceCandidate[],
  lat: number,
  lng: number,
  hintName?: string,
): PlaceCandidate[] {
  const hint = hintName?.trim();
  const scored = cands.map((c) => ({
    ...c,
    distanceM:
      c.lat !== undefined && c.lng !== undefined
        ? Math.round(haversineM(lat, lng, c.lat, c.lng))
        : undefined,
    ...(hint ? { similarity: nameSimilarity(hint, c.name) } : {}),
  }));
  scored.sort((a, b) => {
    if (hint) {
      const d = (b.similarity ?? 0) - (a.similarity ?? 0);
      if (Math.abs(d) > 1e-9) return d;
    }
    return (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity);
  });
  return scored;
}

async function nearbyGoogle(
  lat: number,
  lng: number,
  radiusM: number,
  signal?: AbortSignal,
): Promise<PlaceCandidate[]> {
  const res = await googleFetch(
    "searchNearby",
    {
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: radiusM } },
      // No type filter: prospects are any local business, not just food.
      maxResultCount: 20,
      rankPreference: "DISTANCE",
    },
    signal,
  );
  if (!res.ok) throwForStatus("Google Places", res.status);
  const body = (await res.json()) as { places?: GooglePlace[] };
  return (body.places ?? [])
    .map(googlePlaceToCandidate)
    .filter((c): c is PlaceCandidate => c !== null);
}

interface NominatimReverse extends NominatimHit {
  extratags?: Record<string, string>;
}

/** Map an OpenStreetMap reverse-geocode hit to a PlaceCandidate; null when unusable. */
export function nominatimReverseToCandidate(hit: NominatimReverse): PlaceCandidate | null {
  const base = nominatimHitToCandidate(hit);
  if (!base) return null;
  const x = hit.extratags ?? {};
  return {
    ...base,
    phone: str(x.phone ?? x["contact:phone"]),
    website: str(x.website ?? x["contact:website"]),
    type: inferBusinessSegment(x.amenity ?? hit.address?.amenity, x.cuisine),
  };
}

async function nearbyNominatim(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<PlaceCandidate[]> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: "json",
    zoom: "18",
    addressdetails: "1",
    extratags: "1",
  });
  const res = await fetch(`${NOMINATIM_BASE}/reverse?${params}`, {
    headers: { "User-Agent": NOMINATIM_UA },
    signal,
  });
  if (!res.ok) throwForStatus("Address", res.status);
  const body = (await res.json()) as NominatimReverse | { error?: string };
  if (!body || typeof body !== "object" || "error" in body) return [];
  const c = nominatimReverseToCandidate(body as NominatimReverse);
  return c ? [c] : [];
}

/**
 * Businesses around a GPS fix, ranked for "which one was I at?". Google
 * Places Nearby when Google is available (key or proxy), else a single Nominatim reverse hit.
 */
export async function lookupNearby(
  lat: number,
  lng: number,
  opts: NearbyOptions = {},
): Promise<PlaceCandidate[]> {
  const radiusM = opts.radiusM ?? 120;
  let cands: PlaceCandidate[] = [];
  if (hasGooglePlaces()) cands = await nearbyGoogle(lat, lng, radiusM, opts.signal);
  if (cands.length === 0) cands = await nearbyNominatim(lat, lng, opts.signal);
  return rankNearby(cands, lat, lng, opts.hintName);
}

/**
 * The nearby candidate worth prefilling from without asking, or null: the top
 * hit when its name convincingly matches the hint (similarity >= 0.5), or when
 * it is the only business within 60 m.
 */
export function chooseNearby(cands: PlaceCandidate[]): PlaceCandidate | null {
  const top = cands[0];
  if (!top) return null;
  if ((top.similarity ?? 0) >= 0.5) return top;
  if (cands.length === 1 && top.distanceM !== undefined && top.distanceM <= 60) return top;
  return null;
}
