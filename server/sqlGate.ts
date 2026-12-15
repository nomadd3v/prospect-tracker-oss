/**
 * sqlGate — belt-and-suspenders SQL validator.
 * Rejects anything that isn't a safe, schema-qualified SELECT against bb_prospect.*.
 * Called on every Claude-generated SQL string before execution.
 */

const MAX_SQL_LENGTH = 4000;

// Forbidden DML/DDL/control keywords — word-boundary matched, case-insensitive
const FORBIDDEN_KEYWORD_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|BEGIN|COMMIT|ROLLBACK|SET|RESET|CALL|EXECUTE)\b/i;

// System catalog references — reject any pg_* or information_schema
const SYSTEM_TABLE_RE = /\b(pg_[a-z_]+|information_schema)\b/i;

// Constructs that read a relation without a FROM/JOIN keyword, or that run SQL held in a
// string. Rejected outright: `TABLE x` (shorthand for SELECT * FROM x), `SELECT ... INTO`,
// and the *_to_xml / dblink / large-object function families.
const RELATION_BYPASS_RE =
  /^(TABLE|INTO|(?:query|table|schema|database|cursor)_to_xml[a-z_]*|dblink[a-z_]*|lo_[a-z_]+)$/i;

const ALLOWED_SCHEMA = "bb_prospect";

// Legacy raw-text scan, kept as a second layer behind the token walk. It also looks inside
// string literals, which is deliberately conservative (`'... from home'` is rejected).
const UNQUALIFIED_TABLE_RE =
  /\b(?:FROM|JOIN)\s+(?!bb_prospect\.)([a-z_][a-z0-9_]*)\b/gi;

/**
 * Count unquoted semicolons — a second semicolon means a second statement.
 * Strips single-quoted and double-quoted strings first (simplified heuristic).
 */
function countUnquotedSemicolons(sql: string): number {
  let inSingle = false;
  let inDouble = false;
  let count = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === undefined) continue;
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === ";" && !inSingle && !inDouble) {
      count++;
    }
  }
  return count;
}

type Tok =
  | { t: "ident"; v: string; quoted: boolean } // v: lower-cased when unquoted, exact when quoted
  | { t: "string" }
  | { t: "punct"; v: string }
  | { t: "other" };

type LexResult = { ok: true; toks: Tok[]; text: string } | { ok: false; reason: string };

/**
 * Single-pass lexer. Understands what Postgres understands about where SQL text stops being
 * SQL: `--` comments, NESTED block comments, '...' strings ('' escape), "..." identifiers
 * ("" escape). Anything whose lexical rules we do not model exactly is rejected rather than
 * guessed at: `/*!` and `/*+` hint comments, E'' / U&'' / U&"" / B'' / X'' prefixed literals,
 * backslashes in strings, dollar-quoting, and unterminated anything.
 * `text` is the input with comments blanked out (strings kept) for the legacy regex scan.
 */
function lex(sql: string): LexResult {
  const toks: Tok[] = [];
  let text = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i] as string;
    const next = sql[i + 1] ?? "";
    if (/\s/.test(ch)) { text += ch; i++; continue; }
    if (ch === "-" && next === "-") {
      while (i < n && sql[i] !== "\n" && sql[i] !== "\r") i++;
      text += " ";
      continue;
    }
    if (ch === "/" && next === "*") {
      const hint = sql[i + 2] ?? "";
      if (hint === "!" || hint === "+") {
        return { ok: false, reason: "Executable/hint comment (/*! or /*+) not allowed" };
      }
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") { depth++; i += 2; }
        else if (sql[i] === "*" && sql[i + 1] === "/") { depth--; i += 2; }
        else i++;
      }
      if (depth > 0) return { ok: false, reason: "Unterminated block comment" };
      text += " ";
      continue;
    }
    if (ch === "*" && next === "/") {
      return { ok: false, reason: "Stray block-comment terminator" };
    }
    if (ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (sql[j] === "\\") return { ok: false, reason: "Backslash in string literal not allowed" };
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") { j += 2; continue; }
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) return { ok: false, reason: "Unterminated string literal" };
      toks.push({ t: "string" });
      text += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let v = "";
      let closed = false;
      while (j < n) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') { v += '"'; j += 2; continue; }
          closed = true;
          break;
        }
        v += sql[j];
        j++;
      }
      if (!closed) return { ok: false, reason: "Unterminated quoted identifier" };
      if (v === "") return { ok: false, reason: "Empty quoted identifier" };
      toks.push({ t: "ident", v, quoted: true });
      text += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === "$") {
      // $tag$ dollar-quoting and $1 parameters: neither belongs in generated read SQL.
      return { ok: false, reason: "Dollar sign ($-quoting / parameters) not allowed" };
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$\u0080-\uffff]/.test(sql[j] as string)) j++;
      const word = sql.slice(i, j);
      const after = sql[j] ?? "";
      // E'..', B'..', X'..', N'..', U&'..', U&".." — prefixed literal forms
      if (after === "'" && /^[ebxn]$/i.test(word)) {
        return { ok: false, reason: `Prefixed string literal (${word}'...') not allowed` };
      }
      if (/^u$/i.test(word) && after === "&") {
        return { ok: false, reason: "Unicode-escape literal (U&) not allowed" };
      }
      toks.push({ t: "ident", v: word.toLowerCase(), quoted: false });
      text += word;
      i = j;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === "." || ch === ";") {
      toks.push({ t: "punct", v: ch });
    } else {
      toks.push({ t: "other" });
    }
    text += ch;
    i++;
  }
  return { ok: true, toks, text };
}

// Keywords that end a FROM list at the depth it started.
const FROM_LIST_END = new Set([
  "where", "group", "having", "order", "limit", "offset", "fetch", "for", "window",
  "union", "intersect", "except", "returning",
]);

const isKw = (tok: Tok | undefined, kw: string): boolean =>
  tok !== undefined && tok.t === "ident" && !tok.quoted && tok.v === kw;
const isPunct = (tok: Tok | undefined, v: string): boolean =>
  tok !== undefined && tok.t === "punct" && tok.v === v;

/**
 * Walk the token stream and require every relation position — after FROM, after JOIN, and
 * after each comma of a FROM list — to be exactly `bb_prospect.<name>` (two parts) or a
 * parenthesised subquery. Bare names, other schemas, 3-part names, table functions,
 * `FROM`-taking functions (EXTRACT(x FROM y)) and CTE references are all rejected: the gate
 * cannot tell them from a table, so it does not try.
 */
function checkRelations(toks: Tok[]): SqlGateResult {
  const unq = (name: string): SqlGateResult => ({
    ok: false,
    reason: `Unqualified table reference: "${name}" — all tables must be prefixed with bb_prospect.`,
  });
  let depth = 0;
  const fromListDepths = new Set<number>(); // depths at which a FROM list is open
  let expect = false; // next significant token must be a relation
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i] as Tok;

    if (expect) {
      if (isPunct(tok, "(")) {
        depth++;
        const nxt = toks[i + 1];
        if (isKw(nxt, "select") || isKw(nxt, "with") || isKw(nxt, "values")) {
          expect = false; // subquery — its own FROMs are checked as the walk reaches them
        }
        // else: parenthesised join `( a JOIN b )` — still expecting a relation
        continue;
      }
      if (isKw(tok, "lateral") || isKw(tok, "only")) continue;
      if (tok.t !== "ident") return unq("?");
      const schemaOk = tok.v === ALLOWED_SCHEMA; // quoted must match exactly; unquoted is lower-cased
      const dot = toks[i + 1];
      const tbl = toks[i + 2];
      if (!schemaOk || !isPunct(dot, ".") || tbl === undefined || tbl.t !== "ident") {
        return unq(tok.v);
      }
      if (isPunct(toks[i + 3], ".")) return unq(`${tok.v}.${tbl.v}.…`);
      if (isPunct(toks[i + 3], "(")) return unq(`${tok.v}.${tbl.v}(…)`); // table function
      i += 2;
      expect = false;
      fromListDepths.add(depth);
      continue;
    }

    if (isPunct(tok, "(")) { depth++; continue; }
    if (isPunct(tok, ")")) {
      fromListDepths.delete(depth);
      depth--;
      if (depth < 0) return { ok: false, reason: "Unbalanced parentheses" };
      continue;
    }
    if (isPunct(tok, ";")) {
      if (i !== toks.length - 1) return { ok: false, reason: "Multiple statements detected (extra semicolon)" };
      continue;
    }
    if (isPunct(tok, ",")) {
      // A comma at the depth of an open FROM list separates relations: `FROM a, b`.
      // (Commas in select lists / function args / USING(...) sit outside or deeper.)
      if (fromListDepths.has(depth)) expect = true;
      continue;
    }
    if (tok.t !== "ident" || tok.quoted) continue;
    if (tok.v === "from" || tok.v === "join") {
      expect = true;
      if (tok.v === "from") fromListDepths.add(depth);
      continue;
    }
    if (FROM_LIST_END.has(tok.v)) { fromListDepths.delete(depth); continue; }
  }
  if (expect) return unq("?");
  if (depth !== 0) return { ok: false, reason: "Unbalanced parentheses" };
  return { ok: true };
}
/**
 * Returns the first keyword of the comment-stripped SQL.
 */
function firstKeyword(stripped: string): string {
  const match = /^([A-Za-z_]+)/.exec(stripped.trimStart());
  return match?.[1]?.toUpperCase() ?? "";
}

export type SqlGateResult = { ok: true } | { ok: false; reason: string };

/** Validates model-generated SQL: a single SELECT/WITH over bb_prospect.* relations only. */
export function validateReadOnlySql(sql: string): SqlGateResult {
  // 1. Length cap
  if (sql.length > MAX_SQL_LENGTH) {
    return { ok: false, reason: `SQL exceeds ${MAX_SQL_LENGTH} character limit` };
  }

  // 2. No multi-statement (unquoted semicolons beyond optional trailing one)
  const semiCount = countUnquotedSemicolons(sql);
  // Allow at most one trailing semicolon — but a semicolon in the middle means 2+ statements
  const trimmed = sql.trimEnd();
  const hasTrailingSemi = trimmed.endsWith(";");
  const allowedSemis = hasTrailingSemi ? 1 : 0;
  if (semiCount > allowedSemis) {
    return { ok: false, reason: "Multiple statements detected (extra semicolon)" };
  }

  // 2b. Lex once. Comments are removed HERE, before every scan below — a comment between
  // FROM and the table name used to hide the table from the FROM/JOIN check.
  const lexed = lex(sql);
  if (!lexed.ok) return lexed;

  // 3. First keyword must be SELECT or WITH
  const first = firstKeyword(lexed.text);
  if (first !== "SELECT" && first !== "WITH") {
    return { ok: false, reason: `First keyword must be SELECT or WITH, got: ${first}` };
  }

  // 4. No forbidden DML/DDL keywords (word-boundary, case-insensitive)
  const forbiddenMatch = FORBIDDEN_KEYWORD_RE.exec(sql);
  if (forbiddenMatch !== null) {
    return { ok: false, reason: `Forbidden keyword detected: ${forbiddenMatch[0]}` };
  }

  // 5. No system catalog references
  const systemMatch = SYSTEM_TABLE_RE.exec(sql);
  if (systemMatch !== null) {
    return { ok: false, reason: `System table reference not allowed: ${systemMatch[0]}` };
  }

  // 5b. No relation access that sidesteps FROM/JOIN
  // Matched against identifier tokens (quoted or not), never string contents — prospects are
  // restaurants, and `ILIKE '%table%'` is a legitimate question.
  for (const tok of lexed.toks) {
    if (tok.t === "ident" && RELATION_BYPASS_RE.test(tok.v)) {
      return { ok: false, reason: `Construct not allowed: ${tok.v}` };
    }
  }

  // 6. Every relation position must be bb_prospect-qualified (token walk: comma lists,
  // quoted identifiers, parenthesised joins, UNION arms, subqueries).
  const rel = checkRelations(lexed.toks);
  if (!rel.ok) return rel;

  // 7. Legacy regex over the comment-stripped text, as a second opinion. No exemptions:
  // the old "preceded by ')'" carve-out let `SELECT count(*) FROM prospects` through.
  UNQUALIFIED_TABLE_RE.lastIndex = 0;
  const m = UNQUALIFIED_TABLE_RE.exec(lexed.text);
  if (m !== null) {
    return {
      ok: false,
      reason: `Unqualified table reference: "${m[1] ?? ""}" — all tables must be prefixed with bb_prospect.`,
    };
  }

  return { ok: true };
}
