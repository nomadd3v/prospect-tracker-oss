#!/usr/bin/env node
// Build-time guard: fails the build if any secret-shaped VITE_ env var's
// VALUE turns up in the built dist/ bundle. Wired into `npm run build`
// (see package.json) so a future re-introduction of a leak like
// VITE_INGEST_SECRET / VITE_ADMIN_PIN_HASH fails loudly
// instead of shipping silently.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnv } from "vite";
import { selectSensitiveViteVars, findLeakedValues } from "./lib/bundleSecretScan.mjs";

const root = process.cwd();
// Field bundle lands in dist/assets; the desk bundle in dist/desk/assets
// (DESK_PATH_BUILD). Both ship to prod, so both are scanned. dist/assets is
// required (the guard runs after the field build); dist/desk/assets is
// scanned whenever it exists (skipped for CAPACITOR_BUILD).
const assetDirs = [
  ["dist", "assets"],
  ["dist", "desk", "assets"],
];

if (!existsSync(join(root, ...assetDirs[0]))) {
  console.error(`check-bundle-secrets: ${join(root, ...assetDirs[0])} not found — run this after \`vite build\`.`);
  process.exit(1);
}

// Union of both surfaces' env (mode-specific .env files may differ).
const env = { ...loadEnv("field", root, "VITE_"), ...loadEnv("desk", root, "VITE_") };
const sensitive = selectSensitiveViteVars(env);

const files = assetDirs
  .filter((parts) => existsSync(join(root, ...parts)))
  .flatMap((parts) =>
    readdirSync(join(root, ...parts))
      .filter((f) => f.endsWith(".js"))
      .map((f) => ({ path: join(...parts, f), content: readFileSync(join(root, ...parts, f), "utf8") })),
  );

const leaks = findLeakedValues(sensitive, files);

if (leaks.length > 0) {
  console.error("check-bundle-secrets: SECRET LEAKED INTO BUNDLE:");
  for (const leak of leaks) {
    console.error(`  ${leak.key} found in ${leak.file}`);
  }
  console.error(
    "A VITE_-prefixed env var is inlined into the client bundle by Vite at build time — " +
      "it must never hold a real secret. Move it server-side and drop the VITE_ prefix.",
  );
  process.exit(1);
}

console.log(`check-bundle-secrets: clean (checked ${Object.keys(sensitive).length} sensitive var(s) against ${files.length} bundle file(s)).`);
