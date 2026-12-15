import { describe, it, expect } from "vitest";
import { parseExtraction } from "./extractParse.js";

function fullJson(overrides: Record<string, unknown> = {}): string {
  const base = {
    business: { name: "Cutters Salon", city: "Lakeside" },
    fields: {
      contact: "Pat (owner)",
      phone: "555-555-0147",
      email: "",
      address: "760 Highway 17 S",
      website: "cuttersalon.example",
      problems: ["no https", "no booking"],
      fixes: ["new site", "booking", "google profile", "fourth fix"],
      decisionMaker: "",
      priority: "hot",
      followUpDate: "",
    },
    summary: "Spoke with Pat.",
    proposedStatus: "come_back",
    unsure: [],
    ...overrides,
  };
  return JSON.stringify(base);
}

describe("parseExtraction", () => {
  it("parses a fully-formed response including the new fields", () => {
    const ex = parseExtraction(fullJson());
    expect(ex).not.toBeNull();
    expect(ex?.fields.decisionMaker).toBe("");
    expect(ex?.proposedStatus).toBe("come_back");
    expect(ex?.unsure).toEqual([]);
  });

  it("fills decisionMaker when the model names one separately from contact", () => {
    const ex = parseExtraction(
      fullJson({ fields: { contact: "shift lead", decisionMaker: "Pat (owner)", phone: "", email: "", priority: "", followUpDate: "" } }),
    );
    expect(ex?.fields.decisionMaker).toBe("Pat (owner)");
  });

  it("falls back proposedStatus to '' on an unrecognized value", () => {
    const ex = parseExtraction(fullJson({ proposedStatus: "totally_made_up" }));
    expect(ex?.proposedStatus).toBe("");
  });

  it("drops unknown keys from unsure and dedupes known ones", () => {
    const ex = parseExtraction(fullJson({ unsure: ["phone", "phone", "not_a_field", "decisionMaker"] }));
    expect(ex?.unsure).toEqual(["phone", "decisionMaker"]);
  });

  it("treats a non-array unsure as empty rather than failing the parse", () => {
    const ex = parseExtraction(fullJson({ unsure: "phone" }));
    expect(ex).not.toBeNull();
    expect(ex?.unsure).toEqual([]);
  });

  it("defaults decisionMaker/proposedStatus/unsure when the model omits them entirely (older prompt)", () => {
    const text = JSON.stringify({
      business: { name: "Joe's", city: "Fairview" },
      fields: { contact: "", phone: "", email: "", priority: "", followUpDate: "" },
      summary: "x",
    });
    const ex = parseExtraction(text);
    expect(ex).not.toBeNull();
    expect(ex?.fields.decisionMaker).toBe("");
    expect(ex?.proposedStatus).toBe("");
    expect(ex?.unsure).toEqual([]);
  });

  it("returns null for malformed JSON", () => {
    expect(parseExtraction("not json at all")).toBeNull();
  });

  it("parses the BuildBridge fields and caps fixes at 3", () => {
    const ex = parseExtraction(fullJson());
    expect(ex?.fields.address).toBe("760 Highway 17 S");
    expect(ex?.fields.website).toBe("cuttersalon.example");
    expect(ex?.fields.problems).toEqual(["no https", "no booking"]);
    expect(ex?.fields.fixes).toEqual(["new site", "booking", "google profile"]);
  });

  it("keeps the legacy currentPOS key empty and defaults new lists to []", () => {
    const ex = parseExtraction(fullJson({ fields: { contact: "x", priority: "hot" } }));
    expect(ex?.fields.currentPOS).toBe("");
    expect(ex?.fields.problems).toEqual([]);
    expect(ex?.fields.fixes).toEqual([]);
  });

  it("accepts the new field keys in unsure", () => {
    const ex = parseExtraction(fullJson({ unsure: ["website", "fixes", "address"] }));
    expect(ex?.unsure).toEqual(["website", "fixes", "address"]);
  });
});
