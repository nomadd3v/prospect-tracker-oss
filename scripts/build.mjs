#!/usr/bin/env node
// Prod build: type-check once, build field to dist/, then build desk into
// dist/desk/ (skipped for the APK build, which only ever wants field). tsc -b
// is surface-independent (VITE_SURFACE only affects the @surface vite alias
// at bundle time), so it runs a single time up front.
import { spawnSync } from 'node:child_process'

function run(cmd, args, env) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

run('npx', ['tsc', '-b'])
run('npx', ['vite', 'build'], { VITE_SURFACE: 'field' })
// Fail the build if a secret-shaped VITE_ value was inlined.
run('node', ['scripts/check-bundle-secrets.mjs'], { VITE_SURFACE: 'field' })

if (!process.env.CAPACITOR_BUILD) {
  run('npx', ['vite', 'build'], { VITE_SURFACE: 'desk', DESK_PATH_BUILD: '1' })
  // Re-scan now that dist/desk/assets exists (the checker covers both dirs).
  run('node', ['scripts/check-bundle-secrets.mjs'])
}
