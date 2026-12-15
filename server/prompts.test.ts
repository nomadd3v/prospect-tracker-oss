import { describe, it, expect } from "vitest";
import { ASK_SCHEMA_BLOCK, ASK_SUMMARIZE_BLOCK } from "./askPrompts.js";
import { SYSTEM_BLOCK } from "./prompts.js";
import { EXTRACT_SYSTEM_BLOCK } from "./extractPrompts.js";
import { validateReadOnlySql } from "./sqlGate.js";

const ALL = [ASK_SCHEMA_BLOCK, ASK_SUMMARIZE_BLOCK, SYSTEM_BLOCK, EXTRACT_SYSTEM_BLOCK];

describe("prompts", () => {
  it("never mention the old business or its vendors", () => {
    for (const block of ALL) {
      expect(block).not.toMatch(/\bPOS\b|point-of-sale|Mailchimp/i);
    }
  });

  it("every few-shot SQL passes the SQL gate", () => {
    const sqls = [...ASK_SCHEMA_BLOCK.matchAll(/^A: (\{.*\})$/gm)].map((m) => (JSON.parse(m[1] as string) as { sql: string }).sql);
    expect(sqls.length).toBeGreaterThan(10);
    for (const sql of sqls) {
      const r = validateReadOnlySql(sql);
      expect(r, sql).toEqual({ ok: true });
    }
  });
});
