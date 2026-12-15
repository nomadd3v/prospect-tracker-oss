// Pure logic for the build-time guard against secret-shaped VITE_ vars leaking
// into a built client bundle (e.g. an ingest secret or
// admin PIN hash accidentally given a VITE_ prefix).
//
// Vite inlines `import.meta.env.VITE_X` at build time — the identifier does
// NOT survive into the bundle, only the literal value does. So this checks
// VALUES against bundle text, not names. A name-only grep would go green the
// instant the identifier is renamed or the source comment changes, without
// the underlying secret actually being gone from the shipped JS.

export const SENSITIVE_VITE_VAR_RE = /^VITE_.*(SECRET|TOKEN|HASH|KEY|PIN)/;

// Vars that intentionally ship in the bundle and are safe to — document why
// each one is here so the allowlist can't silently grow.
export const ALLOWLISTED_VITE_VARS = new Set([
  // Public anon key: RLS is the actual boundary, not secrecy of this value.
  "VITE_SUPABASE_ANON_KEY",
]);

/** From a full env object, pick VITE_ vars that look secret-shaped and have a real value, minus the allowlist. */
export function selectSensitiveViteVars(env) {
  /** @type {Record<string,string>} */
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (!SENSITIVE_VITE_VAR_RE.test(key)) continue;
    if (ALLOWLISTED_VITE_VARS.has(key)) continue;
    if (typeof value !== "string" || value.length === 0) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Check each sensitive var's VALUE against each bundle file's content.
 * `files` is an array of { path, content }. Returns one entry per leaked key
 * (first file it's found in), not one per occurrence.
 */
export function findLeakedValues(sensitiveVars, files) {
  const leaks = [];
  for (const [key, value] of Object.entries(sensitiveVars)) {
    const hit = files.find((f) => f.content.includes(value));
    if (hit) leaks.push({ key, file: hit.path });
  }
  return leaks;
}
