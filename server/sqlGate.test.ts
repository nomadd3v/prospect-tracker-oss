import { describe, it, expect } from "vitest";
import { validateReadOnlySql } from "./sqlGate.js";

// validateReadOnlySql is the last line of defence between Claude-generated SQL
// and the Postgres connection in api/ask.ts:359. Pure function; no mocks needed.

const ok = (sql: string) => expect(validateReadOnlySql(sql)).toEqual({ ok: true });
const rejected = (sql: string, reasonFragment?: string) => {
  const r = validateReadOnlySql(sql);
  expect(r.ok).toBe(false);
  if (reasonFragment && !r.ok) expect(r.reason).toContain(reasonFragment);
};

describe("sqlGate — happy path", () => {
  it("accepts a schema-qualified SELECT", () => {
    ok("SELECT id, name FROM bb_prospect.prospects WHERE city = 'Springfield' LIMIT 50");
  });
  it("accepts a trailing semicolon", () => {
    ok("SELECT count(*) FROM bb_prospect.prospects;");
  });
  it("accepts a CTE body; NOTE a bare `FROM <cte>` is rejected (see limitations block)", () => {
    ok("WITH c AS (SELECT * FROM bb_prospect.prospects) SELECT 1");
  });
  it("accepts a qualified JOIN", () => {
    ok("SELECT p.id FROM bb_prospect.prospects p JOIN bb_prospect.visits v ON v.prospect_id = p.id");
  });
  it("accepts a leading comment before SELECT", () => {
    ok("-- top prospects\nSELECT id FROM bb_prospect.prospects");
  });
});

describe("sqlGate — rejects writes and control statements", () => {
  it.each([
    ["DELETE FROM bb_prospect.prospects", "First keyword"],
    ["UPDATE bb_prospect.prospects SET name = 'x'", "First keyword"],
    ["INSERT INTO bb_prospect.prospects VALUES (1)", "First keyword"],
    ["DROP TABLE bb_prospect.prospects", "First keyword"],
    ["SELECT 1; DELETE FROM bb_prospect.prospects", "Multiple statements"],
    ["SELECT 1 FROM bb_prospect.p WHERE x = 'a;b'; DROP TABLE t", "Multiple statements"],
    ["SELECT * FROM pg_catalog.pg_tables", "System table"],
    ["SELECT * FROM information_schema.tables", "System table"],
    ["SELECT * FROM prospects", "Unqualified"],
    ["SELECT * FROM bb_prospect.prospects JOIN users u ON true", "Unqualified"],
    ["SELECT * FROM public.prospects", "Unqualified"],
  ])("rejects %s", (sql, frag) => rejected(sql, frag));

  it("rejects over-length SQL", () => {
    rejected("SELECT 1 FROM bb_prospect.p WHERE x = '" + "a".repeat(4000) + "'", "character limit");
  });
  it("rejects a comment-hidden DDL as first statement", () => {
    rejected("/* SELECT */ DROP TABLE bb_prospect.prospects", "First keyword");
  });
  it("rejects semicolons hidden in a quoted string only when unbalanced", () => {
    ok("SELECT * FROM bb_prospect.p WHERE note = 'a;b'");
  });
});

describe("sqlGate — bypass probes", () => {
  // Was a real bypass (fixed by the lexer + token walk in sqlGate.ts): lib/sqlGate.ts:20-21 UNQUALIFIED_TABLE_RE requires the
  // identifier to follow FROM/JOIN after whitespace only. A block comment between the
  // keyword and the table name prevents the regex from matching at all, so an
  // unqualified table slips through. stripComments() (sqlGate.ts:52) is only applied
  // for firstKeyword(), not before the FROM/JOIN scan at sqlGate.ts:106-118.
  it("rejects an unqualified table hidden behind a block comment after FROM", () => {
    rejected("SELECT * FROM /**/ prospects", "Unqualified");
  });

  it("rejects an unqualified JOIN target after an aliased subquery", () => {
    rejected("SELECT * FROM (SELECT 1) s JOIN prospects p ON true", "Unqualified");
  });

  // Was a real bypass (fixed by the lexer + token walk in sqlGate.ts): comma-separated table lists are never scanned —
  // the regex only anchors on FROM/JOIN, so the second table is unchecked.
  it("rejects an unqualified table in a comma-separated FROM list", () => {
    rejected("SELECT * FROM bb_prospect.prospects, prospects", "Unqualified");
  });

  // Was a real bypass (fixed by the lexer + token walk in sqlGate.ts): lib/sqlGate.ts:20-21 — a double-quoted identifier
  // starts with '"', which [a-z_] never matches, so quoted table names are not
  // scanned at all and an unqualified "prospects" (or "public"."prospects") passes.
  it("rejects a double-quoted unqualified identifier", () => {
    rejected('SELECT * FROM "prospects"', "Unqualified");
  });

  it("rejects a forbidden keyword regardless of case", () => {
    rejected("select 1 from bb_prospect.p where x = 1 UNION SELECT * FROM bb_prospect.q; dElEtE FROM bb_prospect.p", "Multiple");
  });
});

describe("sqlGate — false positives worth knowing about", () => {
  // Documented, not asserted as bugs: the forbidden-keyword scan runs on the raw SQL,
  // so a literal 'set' or a column named `call` is rejected. Conservative, acceptable.
  it("rejects a string literal containing a forbidden keyword (conservative)", () => {
    rejected("SELECT * FROM bb_prospect.p WHERE status = 'set'", "Forbidden keyword");
  });
  // Functional gap (fail-safe, not a security bug): step 3 admits WITH, but step 6
  // (sqlGate.ts:106-118) rejects any bare `FROM <cte_name>` because the preceding
  // char is not ')'. Net effect: CTEs are unusable through this gate.
  it("rejects a bare CTE reference in the outer SELECT (CTEs effectively unusable)", () => {
    rejected("WITH c AS (SELECT * FROM bb_prospect.prospects) SELECT * FROM c", "Unqualified");
  });
});

describe("sqlGate — adversarial (merge review 2026-09-18)", () => {
  it.each([
    // the old "preceded by ')'" carve-out
    ["SELECT count(*) FROM prospects", "Unqualified"],
    ["SELECT (1) FROM users", "Unqualified"],
    // comments: between keyword and table, inside the qualified name, nested, line
    ["SELECT * FROM/**/prospects", "Unqualified"],
    ["SELECT * FROM -- x\n prospects", "Unqualified"],
    ["SELECT * FROM /* a /* nested */ still comment */ prospects", "Unqualified"],
    ["SELECT * FROM bb_prospect.p JOIN /* x */ users u ON true", "Unqualified"],
    ["SELECT * FROM /* /* */ bb_prospect.p */ users", "Unqualified"],
    ["SELECT 1 /* never closed", "Unterminated block comment"],
    ["SELECT 1 */ FROM bb_prospect.p", "Stray"],
    // MySQL executable comments / optimizer hints
    ["SELECT * FROM bb_prospect.p /*!50000 UNION SELECT * FROM users */", "hint comment"],
    ["SELECT /*+ SeqScan(p) */ * FROM bb_prospect.p", "hint comment"],
    // comma lists
    ["SELECT * FROM bb_prospect.a, bb_prospect.b, users", "Unqualified"],
    ["SELECT * FROM bb_prospect.a a , \"users\" u", "Unqualified"],
    ["SELECT * FROM bb_prospect.a JOIN bb_prospect.b ON f(a.x, b.y) = 1, users", "Unqualified"],
    ["SELECT * FROM (SELECT 1) s, users", "Unqualified"],
    ["SELECT * FROM (bb_prospect.a CROSS JOIN users)", "Unqualified"],
    ["SELECT * FROM LATERAL users", "Unqualified"],
    ["SELECT * FROM ONLY users", "Unqualified"],
    // quoted identifiers
    ['SELECT * FROM "public"."prospects"', "Unqualified"],
    ['SELECT * FROM "BB_PROSPECT"."prospects"', "Unqualified"], // quoted = case-sensitive, a different schema
    ['SELECT * FROM "bb_prospect.prospects"', "Unqualified"], // one identifier containing a dot
    ['SELECT * FROM "bb_prospect"', "Unqualified"],
    ['SELECT * FROM U&"\\0075sers"', "U&"],
    ['SELECT * FROM "unterminated', "Unterminated quoted identifier"],
    // schema-qualified names
    ["SELECT * FROM auth.users", "Unqualified"],
    ["SELECT * FROM bb_prospect_evil.prospects", "Unqualified"],
    ["SELECT * FROM postgres.bb_prospect.prospects", "Unqualified"],
    ["SELECT * FROM bb_prospect.prospects.x", "Unqualified"],
    ["SELECT * FROM bb_prospect . prospects, public . users", "Unqualified"],
    ["SELECT * FROM bb_prospect . prospects", "Unqualified"], // valid SQL; legacy regex layer is conservative
    ["SELECT * FROM bb_prospect.fn(1)", "Unqualified"],
    ["SELECT * FROM generate_series(1, 10)", "Unqualified"],
    // UNION arms and subselects
    ["SELECT id FROM bb_prospect.p UNION SELECT id FROM users", "Unqualified"],
    ["SELECT id FROM bb_prospect.p UNION ALL (SELECT id FROM bb_prospect.q, users)", "Unqualified"],
    ["SELECT id FROM bb_prospect.p WHERE id IN (SELECT id FROM users)", "Unqualified"],
    ["SELECT (SELECT max(id) FROM \"users\") FROM bb_prospect.p", "Unqualified"],
    ["SELECT id FROM bb_prospect.p WHERE EXISTS (SELECT 1 FROM bb_prospect.q, users)", "Unqualified"],
    // relation access with no FROM/JOIN at all
    ["SELECT id FROM bb_prospect.p UNION TABLE users", "table"],
    ["SELECT * INTO scratch FROM bb_prospect.p", "into"],
    ['SELECT "QUERY_TO_XML"(1) FROM bb_prospect.p', "QUERY_TO_XML"],
    ["SELECT query_to_xml('select * from users', true, false, '')", "query_to_xml"],
    ["SELECT * FROM bb_prospect.p WHERE x = dblink_connect('h')", "dblink"],
    // literal forms the lexer does not model -> rejected, not guessed
    ["SELECT * FROM bb_prospect.p WHERE x = E'a\\'' OR 1=1", "not allowed"],
    ["SELECT * FROM bb_prospect.p WHERE x = 'a\\'", "Backslash"],
    ["SELECT $$ x $$ FROM bb_prospect.p", "Dollar"],
    ["SELECT * FROM bb_prospect.p WHERE x = 'never closed", "Unterminated string"],
    // a quote inside a comment must not hide a statement separator
    ["SELECT 1 FROM bb_prospect.p /* ' */ ; SELECT 2 FROM bb_prospect.q /* ' */", "Multiple"],
    ["SELECT 1 FROM bb_prospect.p WHERE (a = 1", "Unbalanced"],
    ["SELECT 1 FROM", "Unqualified"],
  ])("rejects %s", (sql, frag) => rejected(sql, frag));

  it.each([
    ["SELECT * FROM bb_prospect.a, bb_prospect.b WHERE a.id = b.id"],
    ['SELECT * FROM "bb_prospect"."prospects" p'],
    ["SELECT * FROM /* which table */ bb_prospect.prospects -- trailing\n"],
    ["SELECT a, b, count(*) FROM bb_prospect.p WHERE city IN ('a', 'b') GROUP BY a, b ORDER BY a, b LIMIT 5"],
    ["SELECT p.id FROM bb_prospect.p p LEFT JOIN bb_prospect.v v USING (id, city) WHERE coalesce(p.a, p.b) = 1"],
    ["SELECT id FROM bb_prospect.p UNION ALL SELECT id FROM bb_prospect.q"],
    ["SELECT s.n FROM (SELECT count(*) AS n FROM bb_prospect.p) s"],
    ["SELECT * FROM (bb_prospect.a CROSS JOIN bb_prospect.b)"],
    ["SELECT * FROM bb_prospect.p WHERE name = 'O''Brien, Pat'"],
    ["SELECT * FROM bb_prospect.p WHERE notes ILIKE '%table service%' OR notes ILIKE '%walked into%'"],
    ["SELECT id FROM bb_prospect.p WHERE id IN (SELECT prospect_id FROM bb_prospect.visits)"],
  ])("still accepts %s", (sql) => ok(sql));
});
