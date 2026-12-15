// Confirms a bearer token is a live Supabase auth session belonging to a
// registered REP before this server hands out anything sensitive (an ingest
// token, a rank/ask/extract/places call).
//
// "Any authenticated user" is NOT enough: the project has open email signup
// with autoconfirm, so anyone on the internet can mint a valid session. The
// gate is bb_prospect.current_rep_id() (security definer: reps.id where
// auth_user_id = auth.uid()) — the same predicate the per-rep write RLS uses. Reuses the app's existing Supabase project — no new
// credential domain.
import { createHash } from "node:crypto";

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, number>(); // sha256(bearer) -> expiry (positive results only)

function cacheKey(bearer: string): string {
  return createHash("sha256").update(bearer).digest("hex");
}

/** Test hook. */
export function _clearRepSessionCache(): void {
  cache.clear();
}

export async function verifyRepSession(
  bearer: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!bearer) return false;
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return false;

  const key = cacheKey(bearer);
  const hit = cache.get(key);
  if (hit && hit > Date.now()) return true;

  try {
    const userRes = await fetchImpl(`${url}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${bearer}`, apikey: anonKey },
    });
    if (!userRes.ok) return false;
    const repRes = await fetchImpl(`${url}/rest/v1/rpc/current_rep_id`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        apikey: anonKey,
        "Content-Type": "application/json",
        "Content-Profile": "bb_prospect",
        "Accept-Profile": "bb_prospect",
      },
      body: "{}",
    });
    if (!repRes.ok) return false;
    const repId = (await repRes.json()) as unknown;
    if (typeof repId !== "string" || repId.length === 0) return false;
    if (cache.size > 1000) cache.clear();
    cache.set(key, Date.now() + CACHE_TTL_MS);
    return true;
  } catch {
    return false;
  }
}

/** Extract a `Bearer x` value from an Authorization header. */
export function bearerFrom(header: string | string[] | undefined): string | undefined {
  return typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : undefined;
}
