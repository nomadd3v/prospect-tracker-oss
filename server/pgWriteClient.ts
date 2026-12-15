// Narrow Postgres write access for location ingest (one RPC, separate role from the read-only pool).

import pg from "pg";

const { Pool } = pg;

// Separate pool + role (bb_prospect_ingest) from pgClient.ts's read-only
// `runReadOnlyQuery`: this one calls a SECURITY DEFINER write RPC (bb_prospect.append_location_points), so it
// must NOT share a connection string with the read-only ask-endpoint role.
const pool = new Pool({
  connectionString: process.env.SUPABASE_WRITE_PG_URL,
  // Verify the server certificate by default (see pgClient.ts for the opt-out).
  ssl: { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" },
  max: 3,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
});

export interface AppendedRow {
  readonly date: string;
  readonly points: unknown;
  readonly miles: number;
}

/**
 * Calls bb_prospect.append_location_points(date, points) — the atomic
 * insert-if-missing + row-locked append + miles-recompute RPC from bb_prospect baseline migration.
 * ts-dedup happens inside the RPC, so retries of the same batch are harmless.
 */
export async function appendLocationPoints(
  date: string,
  points: readonly { lat: number; lng: number; ts: string }[],
): Promise<AppendedRow> {
  const client = await pool.connect();
  try {
    await client.query("SET statement_timeout = 10000");
    const r = await client.query(
      "select date, points, miles from bb_prospect.append_location_points($1::date, $2::jsonb)",
      [date, JSON.stringify(points)],
    );
    const row = r.rows[0] as AppendedRow;
    return row;
  } finally {
    client.release();
  }
}
