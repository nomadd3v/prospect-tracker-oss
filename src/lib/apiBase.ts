// BuildBridge Prospects API (api/ in this repo, deployed with the app on
// Vercel project bb-prospects). The APK has no same-origin server, so every
// caller uses an absolute URL. VITE_AI_RANK_URL overrides it (local/preview).
export const API_ORIGIN = "https://prospects.example.com";

/** URL of the rank endpoint (the build-time override, else the default API origin). */
export function rankUrl(): string {
  const v: unknown = import.meta.env.VITE_AI_RANK_URL;
  return typeof v === "string" && v.trim() ? v.trim() : `${API_ORIGIN}/api/rank`;
}
