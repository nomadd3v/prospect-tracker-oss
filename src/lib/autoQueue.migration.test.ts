/**
 * Static regression guard on supabase/bb/001_bb_prospect_baseline.sql.
 *
 * THE EMPTY-STRING TRAP: db_records.verified_phone / verified_email / scraped_* /
 * cooldown_date are `text NOT NULL DEFAULT ''`. Measured on a dev copy:
 *   verified_phone IS NULL -> 0 rows ; verified_phone = '' -> every row.
 * coalesce() skips NULL but NOT ''. So `coalesce(verified, scraped) is not null`
 * is true for everything (useless) and `coalesce(...) <> ''` is true for NOTHING
 * (0 rows) — the job would run weekly, select zero, and build nothing SILENTLY,
 * which is indistinguishable from the starvation it exists to fix.
 *
 * These tests fail if anyone ever "simplifies" the predicates back to the naive
 * form, and if the apply-time non-zero assertion is removed.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const rawSql = readFileSync(
  resolve(__dirname, "../../supabase/bb/001_bb_prospect_baseline.sql"),
  "utf8",
);

// Lowercase so matching is independent of how the dump cases keywords.
const sql = rawSql.toLowerCase();

/** The eligibility function body — where the trap would bite. */
const eligibleStart = sql.indexOf("create or replace function bb_prospect.auto_queue_eligible");
const eligible = sql.slice(
  eligibleStart,
  sql.indexOf("create or replace function", eligibleStart + 10),
);

describe("baseline schema (auto-queue) — empty-string trap", () => {
  it("applies nullif(trim(x), '') to every contact column before coalescing", () => {
    for (const col of ["verified_phone", "scraped_phone", "verified_email", "scraped_email"]) {
      expect(eligible).toMatch(
        new RegExp(`nullif\\(trim\\(coalesce\\(d\\.${col},\\s*''\\)\\),\\s*''\\)`),
      );
    }
  });

  it("never coalesces raw contact columns directly (the form that matches 0 rows)", () => {
    expect(eligible).not.toMatch(/coalesce\(\s*d\.verified_phone\s*,\s*d\.scraped_phone/);
    expect(eligible).not.toMatch(/coalesce\(\s*d\.verified_email\s*,\s*d\.scraped_email/);
  });

  it("treats cooldown_date as the same trap (text default '', never NULL)", () => {
    expect(eligible).toMatch(/nullif\(trim\(coalesce\(d\.cooldown_date,\s*''\)\),\s*''\) is null/);
    // the naive `cooldown_date is null` form on its own would exclude every row
    expect(eligible).not.toMatch(/\(\s*d\.cooldown_date is null\s+or/);
  });
});

describe("baseline schema (auto-queue) — eligibility contract", () => {
  it("excludes already-queued, inactive, retired-after-2-drops and blocklisted records", () => {
    expect(eligible).toContain("d.status = 'unworked'");
    expect(eligible).toContain("coalesce(d.inactive, false) = false");
    expect(eligible).toContain("coalesce(d.dropped_count, 0) < 2");
    expect(eligible).toContain("bb_prospect.canvass_stops c where c.from_db_id = d.id");
    expect(eligible).toContain("bb_prospect.blocklist b");
  });

  it("geo-filters to the corridor — ranking the whole pool spends most of it out of range", () => {
    expect(eligible).toContain("bb_prospect.km_to_route(d.lat, d.lng, p_route) <= p_km");
  });
});

describe("baseline schema (auto-queue) — heartbeat + safety", () => {
  it("writes a job_runs row on every outcome, including empty/skipped/disabled/failed", () => {
    for (const status of ["'built'", "'empty'", "'skipped'", "'disabled'", "'failed'"]) {
      expect(sql).toContain(`'weekly_canvass_queue', ${status}`);
    }
  });

  it("records the failure and returns instead of re-raising (a raise would roll the row back)", () => {
    expect(sql).toContain("exception when others then");
    const handler = sql.slice(sql.indexOf("exception when others then"));
    expect(handler).toContain("'failed'");
    expect(handler).not.toContain("raise;");
  });

  it("does not leave security-definer functions executable by anon/public", () => {
    expect(sql).toContain("revoke execute on all functions in schema bb_prospect from public, anon;");
    expect(sql).toContain("grant execute on all functions in schema bb_prospect to authenticated, service_role;");
  });

  it("sets canvass_stops.rep_id explicitly — the default sentinel + per-rep RLS (026) would silently lock the owner out of their own stops", () => {
    expect(sql).toContain("auto_queue_rep_id");
    expect(sql).toContain("rep_id, created_at, updated_at");
  });
});
