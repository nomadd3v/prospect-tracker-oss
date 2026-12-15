// Unit tests for legacyImport.
import { describe, it, expect } from "vitest";
import {
  detectVersion,
  parseCompositeAddress,
  convertProspectToLead,
  convertCanvassStop,
  convertDbRecord,
  convertLegacyExport,
} from "./legacyImport";

// ---------------------------------------------------------------------------
// detectVersion
// ---------------------------------------------------------------------------

describe("detectVersion", () => {
  it("detects legacy v1 by numeric version", () => {
    expect(detectVersion({ version: 1 })).toBe("legacy-v1");
  });

  it("detects legacy v1 by prospects key", () => {
    expect(detectVersion({ prospects: [], canvass: [] })).toBe("legacy-v1");
  });

  it("detects legacy v1 by dbAreas key", () => {
    expect(detectVersion({ dbAreas: ["area1"] })).toBe("legacy-v1");
  });

  it("detects legacy v1 by dbBlocklist key", () => {
    expect(detectVersion({ dbBlocklist: [] })).toBe("legacy-v1");
  });

  it("detects current format", () => {
    expect(detectVersion({ version: "1.0", leads: [] })).toBe("current");
  });

  it("detects current format with app field", () => {
    expect(detectVersion({ version: "1.0", app: "Legacy Command", leads: [] })).toBe("current");
  });
});

// ---------------------------------------------------------------------------
// parseCompositeAddress
// ---------------------------------------------------------------------------

describe("parseCompositeAddress", () => {
  it("parses 3-part address (street, city, state zip)", () => {
    const result = parseCompositeAddress("123 Main St, Springfield, IL 12345");
    expect(result).toEqual({
      address: "123 Main St",
      city: "Springfield",
      state: "IL",
      zip: "12345",
    });
  });

  it("parses 2-part address (street, city state zip)", () => {
    const result = parseCompositeAddress("456 Sample Blvd, Fairview IL 12348");
    expect(result).toEqual({
      address: "456 Sample Blvd",
      city: "Fairview",
      state: "IL",
      zip: "12348",
    });
  });

  it("handles empty string", () => {
    const result = parseCompositeAddress("");
    expect(result).toEqual({ address: "", city: "", state: "", zip: "" });
  });

  it("falls back when no comma", () => {
    const result = parseCompositeAddress("just some text");
    expect(result.address).toBe("just some text");
  });

  it("handles multi-word city with 3 parts", () => {
    const result = parseCompositeAddress("100 Oak Dr, Springfield North, IL 12347");
    expect(result.city).toBe("Springfield North");
    expect(result.state).toBe("IL");
    expect(result.zip).toBe("12347");
  });
});

// ---------------------------------------------------------------------------
// convertProspectToLead
// ---------------------------------------------------------------------------

describe("convertProspectToLead", () => {
  const oldProspect = {
    id: "lead_123",
    name: "Joe's Pizza",
    owner: "Joe Smith",
    email: "joe@sample-pizza.example",
    phone: "555-555-1234",
    addr: "123 Main St, Springfield, IL 12345",
    current: "Square for Restaurants",
    website: "https://joespizza.com",
    menu: "https://joespizza.com/menu",
    notes: "Interested in POS upgrade",
    status: "Open",
    followUp: "2026-04-15",
    lastContact: "2026-04-05T14:30:00Z",
    fromDb: "db_place_123",
    activityLog: [
      { text: "Called owner", ts: "2026-04-05T14:30:00Z", type: "call" },
    ],
    _ts: { name: 1712406645123 },
  };

  it("maps all fields correctly", () => {
    const lead = convertProspectToLead(oldProspect);
    expect(lead.id).toBe("lead_123");
    expect(lead.name).toBe("Joe's Pizza");
    expect(lead.contact).toBe("Joe Smith");
    expect(lead.owner).toBe("Joe Smith");
    expect(lead.email).toBe("joe@sample-pizza.example");
    expect(lead.phone).toBe("555-555-1234");
    expect(lead.address).toBe("123 Main St");
    expect(lead.city).toBe("Springfield");
    expect(lead.state).toBe("IL");
    expect(lead.zip).toBe("12345");
    expect(lead.website).toBe("https://joespizza.com");
    expect(lead.menuLink).toBe("https://joespizza.com/menu");
    expect(lead.notes).toBe("Interested in POS upgrade");
    expect(lead.followUpDate).toBe("2026-04-15");
    expect(lead.lastContact).toBe("2026-04-05T14:30:00Z");
  });

  it("maps status to stage", () => {
    expect(convertProspectToLead({ ...oldProspect, status: "Open" }).stage).toBe("new");
    expect(convertProspectToLead({ ...oldProspect, status: "Won" }).stage).toBe("won");
    expect(convertProspectToLead({ ...oldProspect, status: "Lost" }).stage).toBe("lost");
    expect(convertProspectToLead({ ...oldProspect, status: "Abandoned" }).stage).toBe("lost");
  });

  it("converts activityLog to activities", () => {
    const lead = convertProspectToLead(oldProspect);
    expect(lead.activities).toHaveLength(1);
    expect(lead.activities[0].type).toBe("call");
    expect(lead.activities[0].text).toBe("Called owner");
    expect(lead.activities[0].timestamp).toBe("2026-04-05T14:30:00Z");
    expect(lead.activities[0].id).toBeTruthy();
  });

  it("tags fromDb reference", () => {
    const lead = convertProspectToLead(oldProspect);
    expect(lead.tags).toContain("legacy-db:db_place_123");
    expect(lead.source).toBe("Database");
  });

  it("sets defaults for new fields", () => {
    const lead = convertProspectToLead(oldProspect);
    expect(lead.type).toBe("Restaurant");
    expect(lead.value).toBe(0);
    expect(lead.monthlyRecurring).toBe(0);
    expect(lead.priority).toBe("warm");
    expect(lead.followUps).toEqual([]);
    expect(lead.referredBy).toBe("");
  });
});

// ---------------------------------------------------------------------------
// convertCanvassStop
// ---------------------------------------------------------------------------

describe("convertCanvassStop", () => {
  const oldStop = {
    id: "canvass_123",
    name: "Marco's Kitchen",
    addr: "456 Sample Blvd, Lakeside, IL 29575",
    phone: "555-555-0456",
    email: "marco@sample-kitchen.example",
    website: "https://marcos.com",
    status: "Not visited yet",
    date: "4/6/2026",
    added: "2026-04-06T08:00:00Z",
    fromDb: "db_place_456",
    lat: 33.709,
    lng: -78.8867,
    priority: "Hot",
    score: 78,
    history: [{ status: "Not visited yet", ts: "2026-04-06T08:00:00Z" }],
    notesLog: [{ text: "Looks busy", ts: "2026-04-06T09:00:00Z", system: false }],
  };

  it("maps all fields correctly", () => {
    const stop = convertCanvassStop(oldStop);
    expect(stop.id).toBe("canvass_123");
    expect(stop.name).toBe("Marco's Kitchen");
    expect(stop.address).toBe("456 Sample Blvd");
    expect(stop.city).toBe("Lakeside");
    expect(stop.state).toBe("IL");
    expect(stop.zip).toBe("29575");
    expect(stop.phone).toBe("555-555-0456");
    expect(stop.fromDbId).toBe("db_place_456");
    expect(stop.createdAt).toBe("2026-04-06T08:00:00Z");
  });

  it("preserves lat/lng", () => {
    const stop = convertCanvassStop(oldStop);
    expect(stop.lat).toBe(33.709);
    expect(stop.lng).toBe(-78.8867);
  });

  it("maps canvass status strings to snake_case", () => {
    expect(convertCanvassStop({ ...oldStop, status: "Not visited yet" }).status).toBe("not_visited");
    expect(convertCanvassStop({ ...oldStop, status: "No answer / closed" }).status).toBe("no_answer");
    expect(convertCanvassStop({ ...oldStop, status: "Come back later" }).status).toBe("come_back");
    expect(convertCanvassStop({ ...oldStop, status: "Decision maker unavailable" }).status).toBe("dmu_unavailable");
    expect(convertCanvassStop({ ...oldStop, status: "Dropped folder" }).status).toBe("dropped_folder");
    expect(convertCanvassStop({ ...oldStop, status: "Converted" }).status).toBe("converted");
    expect(convertCanvassStop({ ...oldStop, status: "Not interested" }).status).toBe("not_interested");
    expect(convertCanvassStop({ ...oldStop, status: "Permanently closed" }).status).toBe("permanently_closed");
    expect(convertCanvassStop({ ...oldStop, status: "Wrong business type" }).status).toBe("wrong_type");
    expect(convertCanvassStop({ ...oldStop, status: "Already a customer" }).status).toBe("already_customer");
    expect(convertCanvassStop({ ...oldStop, status: "Duplicate" }).status).toBe("duplicate");
  });

  it("converts priority string to sort number", () => {
    expect(convertCanvassStop({ ...oldStop, priority: "Fire" }).priority).toBe(1);
    expect(convertCanvassStop({ ...oldStop, priority: "Hot" }).priority).toBe(2);
    expect(convertCanvassStop({ ...oldStop, priority: "Warm" }).priority).toBe(3);
    expect(convertCanvassStop({ ...oldStop, priority: "Cold" }).priority).toBe(4);
    expect(convertCanvassStop({ ...oldStop, priority: "Dead" }).priority).toBe(5);
  });

  it("parses localized date to YYYY-MM-DD", () => {
    const stop = convertCanvassStop(oldStop);
    expect(stop.date).toBe("2026-04-06");
  });

  it("converts history timestamps", () => {
    const stop = convertCanvassStop(oldStop);
    expect(stop.history[0].timestamp).toBe("2026-04-06T08:00:00Z");
    expect(stop.history[0].status).toBe("not_visited");
  });

  it("converts notesLog with ids", () => {
    const stop = convertCanvassStop(oldStop);
    expect(stop.notesLog[0].text).toBe("Looks busy");
    expect(stop.notesLog[0].id).toBeTruthy();
    expect(stop.notesLog[0].timestamp).toBe("2026-04-06T09:00:00Z");
  });
});

// ---------------------------------------------------------------------------
// convertDbRecord
// ---------------------------------------------------------------------------

describe("convertDbRecord", () => {
  const oldRecord = {
    id: "db_place_123",
    n: "Angelo's Pizza",
    a: "7103 N Kings Hwy",
    ci: "Springfield",
    zi: "29572",
    ty: "pizza restaurant",
    ph: "(555) 555-2001",
    web: "angelospizza.com",
    mn: "angelospizza.com/menu",
    em: "info@sample-trattoria.example",
    es: "valid",
    lt: 33.732,
    lg: -78.853,
    rt: 4.5,
    rv: 312,
    ch: false,
    cn: "Angelo Russo",
    ct: "Owner",
    ar: "North End",
    da: "Mon",
    grp: "Priority A",
    df: 2,
    st: "in_canvass",
    sc: 85,
    pr: "Hot",
    nt: "Very interested",
    co: "2026-05-01",
  };

  it("expands abbreviated fields", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.businessName).toBe("Angelo's Pizza");
    expect(rec.address).toBe("7103 N Kings Hwy");
    expect(rec.city).toBe("Springfield");
    expect(rec.zip).toBe("29572");
    expect(rec.type).toBe("pizza restaurant");
    expect(rec.scrapedPhone).toBe("(555) 555-2001");
    expect(rec.website).toBe("angelospizza.com");
    expect(rec.menuLink).toBe("angelospizza.com/menu");
    expect(rec.scrapedEmail).toBe("info@sample-trattoria.example");
    expect(rec.scrapedContactName).toBe("Angelo Russo");
    expect(rec.scrapedContactTitle).toBe("Owner");
    expect(rec.area).toBe("North End");
    expect(rec.dayAssigned).toBe("Mon");
    expect(rec.droppedCount).toBe(2);
    expect(rec.notes).toBe("Very interested");
    expect(rec.cooldownDate).toBe("2026-05-01");
  });

  it("preserves lat/lng", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.lat).toBe(33.732);
    expect(rec.lng).toBe(-78.853);
  });

  it("preserves rating/reviews", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.rating).toBe(4.5);
    expect(rec.reviews).toBe(312);
  });

  it("lowercases priority", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.priority).toBe("hot");
  });

  it("preserves status", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.status).toBe("in_canvass");
  });

  it("converts grp to tags array", () => {
    const rec = convertDbRecord(oldRecord);
    expect(rec.tags).toEqual(["Priority A"]);
  });

  it("handles record with no grp but existing tags", () => {
    const rec = convertDbRecord({ ...oldRecord, grp: undefined, tags: ["chain"] });
    expect(rec.tags).toEqual(["chain"]);
  });
});

// ---------------------------------------------------------------------------
// convertLegacyExport (full round trip)
// ---------------------------------------------------------------------------

describe("convertLegacyExport", () => {
  it("converts a full legacy backup", () => {
    const legacy = {
      version: 1,
      exportedAt: "2026-04-06T10:00:00Z",
      prospects: [{ id: "p1", name: "Test", status: "Open", addr: "1 St, City, IL 12345" }],
      canvass: [{ id: "c1", name: "Stop", status: "Not visited yet", addr: "2 St, City, IL 12345", lat: 33.7, lng: -78.9 }],
      dbRecords: [{ id: "d1", n: "DB Rec", a: "3 St", ci: "City", zi: "12345", sc: 80, pr: "Hot" }],
      dbAreas: ["Area1"],
      dbBlocklist: ["Closed Place"],
      snapshots: [],
    };

    const result = convertLegacyExport(legacy);

    expect(result.leads).toHaveLength(1);
    expect(result.leads[0].name).toBe("Test");
    expect(result.leads[0].stage).toBe("new");

    expect(result.canvassStops).toHaveLength(1);
    expect(result.canvassStops[0].status).toBe("not_visited");
    expect(result.canvassStops[0].lat).toBe(33.7);
    expect(result.canvassStops[0].lng).toBe(-78.9);

    expect(result.dbRecords).toHaveLength(1);
    expect(result.dbRecords[0].businessName).toBe("DB Rec");
    expect(result.dbRecords[0].priority).toBe("hot");

    expect(result.blocklist).toEqual(["Closed Place"]);
    expect(result.dayLogs).toEqual([]);
  });

  it("handles empty legacy backup", () => {
    const result = convertLegacyExport({ version: 1 });
    expect(result.leads).toEqual([]);
    expect(result.canvassStops).toEqual([]);
    expect(result.dbRecords).toEqual([]);
    expect(result.blocklist).toEqual([]);
  });
});
