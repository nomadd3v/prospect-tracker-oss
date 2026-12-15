/**
 * Legacy import converter — transforms exports from the old prospect-tracker
 * app (version: 1, JSX/JS) into the current schema (version: "1.0", TS).
 */

import type {
  ProspectLead,
  CanvassStop,
  CanvassStatus,
  DbRecord,
  DbPriority,
  DbStatus,
  Stage,
  Activity,
  CanvassNote,
} from "../types/prospect";
import { calcScore, scoreToPriority } from "../types/prospect";

// ---------------------------------------------------------------------------
// Version detection
// ---------------------------------------------------------------------------

export type ImportVersion = "legacy-v1" | "current";

/** Detect which export format a JSON file uses. */
export function detectVersion(data: Record<string, unknown>): ImportVersion {
  // Legacy signals: version is number 1, has "prospects" instead of "leads",
  // has "dbAreas" or "dbBlocklist" keys
  if (data.version === 1) return "legacy-v1";
  if ("prospects" in data && !("leads" in data)) return "legacy-v1";
  if ("dbAreas" in data || "dbBlocklist" in data) return "legacy-v1";
  return "current";
}

// ---------------------------------------------------------------------------
// Address parser — splits "123 Main St, City IL 12345" into parts
// ---------------------------------------------------------------------------

interface ParsedAddress {
  address: string;
  city: string;
  state: string;
  zip: string;
}

const US_STATES = new Set([
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA",
  "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
  "NM","NY","NC","ND","OH","OK","OR","PA","RI","IL","SD","TN","TX","UT","VT",
  "VA","WA","WV","WI","WY","DC",
]);

/** Split a one-line address ("123 Main St, City ST 12345") into its parts. */
export function parseCompositeAddress(raw: string): ParsedAddress {
  if (!raw) return { address: "", city: "", state: "", zip: "" };

  // Try "123 Main St, City, ST 12345" or "123 Main St, City ST 12345"
  const parts = raw.split(",").map((s) => s.trim());

  if (parts.length >= 2) {
    const address = parts[0];
    // Last part might be "IL 12345" or "Springfield IL 12345" or just "IL"
    const lastPart = parts[parts.length - 1];
    const tokens = lastPart.split(/\s+/);

    // Find state abbreviation in tokens
    let state = "";
    let zip = "";
    let cityTokens: string[] = [];

    for (let i = 0; i < tokens.length; i++) {
      if (US_STATES.has(tokens[i].toUpperCase())) {
        cityTokens = tokens.slice(0, i);
        state = tokens[i].toUpperCase();
        zip = tokens.slice(i + 1).join(" ");
        break;
      }
    }

    // If no state found, check for zip at end (5 digits)
    if (!state) {
      const zipMatch = lastPart.match(/(\d{5}(?:-\d{4})?)$/);
      if (zipMatch) {
        zip = zipMatch[1];
        const rest = lastPart.slice(0, -zipMatch[0].length).trim();
        const restTokens = rest.split(/\s+/);
        if (restTokens.length > 0 && US_STATES.has(restTokens[restTokens.length - 1].toUpperCase())) {
          state = restTokens.pop()!.toUpperCase();
        }
        cityTokens = restTokens;
      } else {
        cityTokens = tokens;
      }
    }

    // City comes from middle part(s) or from tokens before the state
    let city = "";
    if (parts.length >= 3) {
      // "123 Main St, Springfield, IL 12345"
      city = parts.slice(1, -1).join(", ");
    } else {
      // "123 Main St, Springfield IL 12345"
      city = cityTokens.join(" ");
    }

    return { address, city, state, zip };
  }

  // Fallback: couldn't parse, dump everything into address
  return { address: raw, city: "", state: "", zip: "" };
}

// ---------------------------------------------------------------------------
// Status mapping
// ---------------------------------------------------------------------------

const STATUS_TO_STAGE: Record<string, Stage> = {
  "Open": "new",
  "Won": "won",
  "Lost": "lost",
  "Abandoned": "lost",
};

const CANVASS_STATUS_MAP: Record<string, CanvassStatus> = {
  "Not visited yet": "not_visited",
  "No answer / closed": "no_answer",
  "Not interested": "not_interested",
  "Come back later": "come_back",
  "Decision maker unavailable": "dmu_unavailable",
  "Dropped folder": "dropped_folder",
  "Converted": "converted",
  "Permanently closed": "permanently_closed",
  "Incorrect address": "permanently_closed",
  "Duplicate": "duplicate",
  "Wrong business type": "wrong_type",
  "Already a customer": "already_customer",
  // Fallback-friendly: also accept "Visited"
  "Visited": "no_answer",
};

const PRIORITY_STRING_TO_NUMBER: Record<string, number> = {
  "Fire": 1,
  "Hot": 2,
  "Warm": 3,
  "Cold": 4,
  "Dead": 5,
};

// ---------------------------------------------------------------------------
// Legacy export shapes
//
// The old prospect-tracker app (JSX/JS, no TS) never had formal types — these
// interfaces are reverse-engineered from the field accesses below (including
// its short-key DB-record shorthand, e.g. `n`/`a`/`ci` for
// name/address/city). All fields are optional because the legacy exports are
// not schema-validated; every read site already falls back with `||` to a
// safe default, so loosely-typed optional fields preserve that behavior
// exactly while replacing `any`.
// ---------------------------------------------------------------------------

interface LegacyActivity {
  id?: string;
  type?: string;
  text?: string;
  ts?: string;
  timestamp?: string;
}

interface LegacyProspect {
  id?: string;
  name?: string;
  owner?: string;
  phone?: string;
  email?: string;
  addr?: string;
  address?: string;
  fromDb?: string;
  status?: string;
  notes?: string;
  current?: string;
  website?: string;
  menu?: string;
  followUp?: string;
  lastContact?: string;
  createdAt?: string;
  updatedAt?: string;
  _ts?: { name?: string | number };
  activityLog?: LegacyActivity[];
}

interface LegacyCanvassNote {
  id?: string;
  text?: string;
  ts?: string;
  timestamp?: string;
  system?: boolean;
}

interface LegacyCanvassHistoryEntry {
  status?: string;
  ts?: string;
  timestamp?: string;
}

interface LegacyCanvassStop {
  id?: string;
  name?: string;
  addr?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  status?: string;
  date?: string;
  priority?: string;
  notes?: string;
  notesLog?: LegacyCanvassNote[];
  history?: LegacyCanvassHistoryEntry[];
  followUp?: string;
  followUpDate?: string;
  fromDb?: string;
  fromDbId?: string;
  convertedLeadId?: string;
  lat?: number | string;
  lng?: number | string;
  added?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface LegacyDbRecord {
  id?: string;
  n?: string; name?: string; business_name?: string;
  a?: string; address?: string;
  ci?: string; city?: string;
  zi?: string; zip?: string;
  ar?: string; area?: string;
  ph?: string; phone?: string;
  verified_phone?: string; verifiedPhone?: string;
  em?: string; email?: string;
  verified_email?: string; verifiedEmail?: string;
  web?: string; website?: string;
  ty?: string; type?: string;
  rt?: number | string; rating?: number | string;
  rv?: number | string; reviews?: number | string;
  sc?: number | string; score?: number | string;
  pr?: string; priority?: string;
  st?: string; status?: string;
  da?: string; dayAssigned?: string;
  cn?: string; contactName?: string; scraped_contact_name?: string;
  verified_contact_name?: string; verifiedContactName?: string;
  ct?: string; contactTitle?: string; scraped_contact_title?: string;
  verified_contact_title?: string; verifiedContactTitle?: string;
  nt?: string; notes?: string;
  mn?: string; menuLink?: string;
  co?: string; cooldownDate?: string;
  df?: number | string; droppedCount?: number | string;
  tags?: string[]; grp?: string;
  lt?: number | string; lat?: number | string;
  lg?: number | string; lng?: number | string;
  currentPOS?: string; current_pos?: string;
  contractExpiresDate?: string; contract_expires_date?: string;
  referralSource?: string; referral_source?: string;
  createdAt?: string;
  updatedAt?: string;
}

// ---------------------------------------------------------------------------
// Per-type converters
// ---------------------------------------------------------------------------

function generateId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/** Convert a legacy prospect into a lead. */
export function convertProspectToLead(old: LegacyProspect): ProspectLead {
  const addr = parseCompositeAddress(old.addr || old.address || "");
  const now = new Date().toISOString();

  // Map activityLog → activities
  const activities: Activity[] = (old.activityLog || []).map((a) => ({
    id: a.id || generateId(),
    type: (a.type as Activity["type"]) || "note",
    text: a.text || "",
    timestamp: a.ts || a.timestamp || now,
  }));

  return {
    id: old.id || generateId(),
    name: old.name || "",
    contact: old.owner || "",
    phone: old.phone || "",
    email: old.email || "",
    address: addr.address,
    city: addr.city,
    state: addr.state,
    zip: addr.zip,
    type: "Restaurant",
    value: 0,
    monthlyRecurring: 0,
    source: old.fromDb ? "Database" : "Other",
    priority: "warm",
    stage: (old.status && STATUS_TO_STAGE[old.status]) || "new",
    notes: old.notes || "",
    website: old.website || "",
    menuLink: old.menu || "",
    owner: old.owner || "",
    followUpDate: old.followUp || "",
    lastContact: old.lastContact || "",
    lostReason: old.status === "Lost" || old.status === "Abandoned" ? "Imported from legacy" : "",
    referredBy: "",
    tags: old.fromDb ? [`legacy-db:${old.fromDb}`] : [],
    activities,
    followUps: [],
    createdAt: old.createdAt || old._ts?.name ? new Date(old._ts?.name as string | number).toISOString() : now,
    updatedAt: old.updatedAt || now,
  };
}

/** Convert a legacy canvass stop into the current stop shape. */
export function convertCanvassStop(old: LegacyCanvassStop): CanvassStop {
  const addr = parseCompositeAddress(old.addr || old.address || "");
  const now = new Date().toISOString();

  // Parse date — old app uses localized strings like "4/6/2026"
  let date = old.date || "";
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const d = new Date(date);
    if (!isNaN(d.getTime())) {
      date = d.toISOString().slice(0, 10);
    }
  }

  const notesLog: CanvassNote[] = (old.notesLog || []).map((n) => ({
    id: n.id || generateId(),
    text: n.text || "",
    timestamp: n.ts || n.timestamp || now,
    system: n.system ?? false,
  }));

  const history = (old.history || []).map((h) => ({
    status: (CANVASS_STATUS_MAP[h.status || ""] || h.status || "not_visited") as CanvassStatus,
    timestamp: h.ts || h.timestamp || now,
  }));

  return {
    id: old.id || generateId(),
    name: old.name || "",
    address: addr.address,
    city: addr.city,
    state: addr.state,
    zip: addr.zip,
    phone: old.phone || "",
    email: old.email || "",
    website: old.website || "",
    status: (CANVASS_STATUS_MAP[old.status || ""] || "not_visited") as CanvassStatus,
    date,
    priority: (old.priority !== undefined ? PRIORITY_STRING_TO_NUMBER[old.priority] : undefined) ?? 99,
    notes: old.notes || "",
    notesLog,
    history,
    followUpDate: old.followUp || old.followUpDate || "",
    fromDbId: old.fromDb || old.fromDbId || "",
    convertedLeadId: old.convertedLeadId || "",
    lat: Number(old.lat) || undefined,
    lng: Number(old.lng) || undefined,
    createdAt: old.added || old.createdAt || now,
    updatedAt: old.updatedAt || now,
  };
}

/** Convert a legacy database record into the current record shape. */
export function convertDbRecord(old: LegacyDbRecord): DbRecord {
  const now = new Date().toISOString();
  const priority = (old.pr || old.priority || "warm").toLowerCase() as DbPriority;
  const status = (old.st || old.status || "unworked") as DbStatus;

  const rec: DbRecord = {
    id: old.id || generateId(),
    businessName: old.n || old.name || old.business_name || "",
    address: old.a || old.address || "",
    city: old.ci || old.city || "",
    zip: old.zi || old.zip || "",
    area: old.ar || old.area || "",
    scrapedPhone: old.ph || old.phone || "",
    verifiedPhone: old.verified_phone || old.verifiedPhone || "",
    scrapedEmail: old.em || old.email || "",
    verifiedEmail: old.verified_email || old.verifiedEmail || "",
    website: old.web || old.website || "",
    type: old.ty || old.type || "",
    rating: Number(old.rt ?? old.rating ?? 0),
    reviews: Number(old.rv ?? old.reviews ?? 0),
    score: Number(old.sc ?? old.score ?? 0),
    priority,
    status,
    dayAssigned: old.da || old.dayAssigned || "",
    scrapedContactName: old.cn || old.contactName || old.scraped_contact_name || "",
    verifiedContactName: old.verified_contact_name || old.verifiedContactName || "",
    scrapedContactTitle: old.ct || old.contactTitle || old.scraped_contact_title || "",
    verifiedContactTitle: old.verified_contact_title || old.verifiedContactTitle || "",
    notes: old.nt || old.notes || "",
    menuLink: old.mn || old.menuLink || "",
    cooldownDate: old.co || old.cooldownDate || "",
    droppedCount: Number(old.df ?? old.droppedCount ?? 0),
    tags: old.tags || (old.grp ? [old.grp] : []),
    lat: Number(old.lt ?? old.lat ?? 0),
    lng: Number(old.lg ?? old.lng ?? 0),
    referralSource: old.referralSource || old.referral_source || "",
    createdAt: old.createdAt || now,
    updatedAt: old.updatedAt || now,
  };

  // Recalculate score if it was 0 (old app may not have scored all records)
  if (rec.score === 0 && rec.businessName) {
    rec.score = calcScore(rec);
    rec.priority = scoreToPriority(rec.score);
  }

  return rec;
}

// ---------------------------------------------------------------------------
// Full export converter
// ---------------------------------------------------------------------------

export interface ConvertedImport {
  leads: ProspectLead[];
  canvassStops: CanvassStop[];
  dbRecords: DbRecord[];
  dayLogs: never[]; // Legacy app has no day logs
  blocklist: string[];
}

/** Convert a whole legacy export file into current collections. */
export function convertLegacyExport(data: Record<string, unknown>): ConvertedImport {
  // Legacy exports are not schema-validated on write; the shape is asserted
  // here at the single entry point rather than re-validated field-by-field —
  // every per-type converter above treats each field as optional and falls
  // back safely, so a malformed row degrades gracefully instead of throwing.
  const prospects = (data.prospects as LegacyProspect[]) || [];
  const canvass = (data.canvass as LegacyCanvassStop[]) || [];
  const dbRecords = (data.dbRecords as LegacyDbRecord[]) || [];
  const dbBlocklist = (data.dbBlocklist as string[]) || [];

  return {
    leads: prospects.map(convertProspectToLead),
    canvassStops: canvass.map(convertCanvassStop),
    dbRecords: dbRecords.map(convertDbRecord),
    dayLogs: [],
    blocklist: dbBlocklist,
  };
}
