// Auth headers for the bb-prospects API (api/ in this repo): the signed-in
// rep's Supabase access token, verified server-side against
// bb_prospect.current_rep_id(). No shared secret ships in the bundle.
import { getSupabase } from "./supabase";

/** `{ Authorization: "Bearer <access token>" }` for the current session, or `{}` when signed out. */
export async function proxyAuthHeaders(): Promise<Record<string, string>> {
  const sb = getSupabase();
  if (!sb) return {};
  try {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
