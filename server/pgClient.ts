// Read-only Postgres access used to run validated, model-generated SELECT statements.

import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.SUPABASE_READONLY_PG_URL,
  // Verify the server certificate by default. Some poolers present a chain the runtime does not
  // trust; set PG_SSL_REJECT_UNAUTHORIZED=false only for those, and prefer supplying the CA instead.
  ssl: { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" },
  max: 3,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
});

export interface QueryResult {
  readonly rows: unknown[];
  readonly rowCount: number;
}

/**
 * Acquires a client from the pool, opens a READ ONLY transaction with a 10s statement timeout,
 * runs the provided SQL, and releases the client.
 * The role-level default_transaction_read_only=on set on bb_prospect_reader enforces
 * read-only at the DB level as a second line of defence.
 */
export async function runReadOnlyQuery(sql: string): Promise<QueryResult> {
  const client = await pool.connect();
  try {
    // Run inside a READ ONLY transaction with a transaction-local timeout, so neither the
    // setting nor any write can outlive this request on a pooled connection.
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = 10000");
    const r = await client.query(sql);
    return {
      rows: r.rows,
      rowCount: r.rowCount ?? r.rows.length,
    };
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}
