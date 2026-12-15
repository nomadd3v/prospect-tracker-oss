# Prospect Tracker

[![CI](https://github.com/nomadd3v/prospect-tracker-oss/actions/workflows/ci.yml/badge.svg)](https://github.com/nomadd3v/prospect-tracker-oss/actions/workflows/ci.yml)

A field CRM and canvassing tool for a one-person sales operation: plan a day's route of walk-in
visits, log each visit by typing or by voice memo, and move leads through a pipeline
(visited, fixes given, interested, quoted, won).

> Portfolio copy. All business, contact and location data in this repository is synthetic
> (`example` domains, `555` phone numbers, made-up business names and a fictional town). It is
> not connected to any live system. See `LICENSE`.

## What it does

- **Canvass and route.** Daily stop list, route ordering, corridor planning, mileage tracking from
  background GPS, end-of-day summary.
- **Voice and photo capture.** One-tap voice memos and storefront photos (offline queue, upload
  when online). A transcript can be turned into structured stop/lead fields by an LLM, shown for
  review before anything is written.
- **Leads pipeline.** Kanban and list views, per-lead fixes and quote, follow-ups, exports (CSV, KMZ).
- **Place lookup.** Google Places (via a server proxy) or free OpenStreetMap, with a merge panel
  that shows the diff before a stop is changed.
- **Ask.** Natural-language questions about the data. The model writes one SQL `SELECT`; a
  token-level gate (`server/sqlGate.ts`) and a read-only database role check it before it runs.
- **Offline first.** Writes queue on the device and sync per row to Supabase.
- Two surfaces from one codebase: a phone-first field app and a desktop desk view.

## Screenshots

Captured from a local production build with a mocked backend and synthetic data
(`e2e/bb/screenshots.spec.ts`; regenerate with `npm run test:e2e`).

| Leads | Lead detail | Canvass |
| --- | --- | --- |
| ![Leads](docs/screenshots/leads.png) | ![Lead detail](docs/screenshots/lead-detail.png) | ![Canvass](docs/screenshots/canvass.png) |

## Stack

React 19, TypeScript (strict), Vite, Tailwind-style CSS tokens, Leaflet, Recharts, Capacitor
(Android shell), Supabase (Postgres + Auth + Storage, row-level security), Vercel serverless
functions (`api/`, helpers in `server/`), Anthropic SDK, Vitest and Playwright.

## Run it

```bash
cp .env.example .env.local     # fill in your own Supabase project values
npm ci
npm run dev                    # field surface
npm run dev:desk               # desk surface
npm test                       # unit tests (Vitest)
npm run test:server            # API/server helper tests
npm run typecheck:server
npm run lint
npm run build                  # production build + bundle secret scan
```

Database: apply `supabase/bb/001..004` (each has a `.rollback.sql`) to a fresh Supabase project.
The app needs a signed-in user linked to a row in `bb_prospect.reps`.

The Playwright suite (`npm run test:e2e`) mocks Supabase and serves the built app with
`vite preview`; it is not part of the default test run. Build first with placeholder
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` values, and set `OFFLINE=1` to skip the tests
that call a live deployment (CI does both).

## Security notes

- A Content-Security-Policy is set in `vercel.json` (and served by `vite preview` from the same
  file, so the e2e run fails on any violation). `server/csp.test.ts` keeps the policy and the
  allowed API origin in sync. Scripts are limited to same-origin files plus one hashed inline script; styles allow `'unsafe-inline'`.
- The API's per-caller rate limit is in memory, so it is per serverless instance, not global.
  Treat it as a speed bump; put a shared limiter in front for real abuse protection.

## Layout

```
src/            app (components in crm/; the Database tab is split into Database*Panel files, state in store/, logic in lib/, hooks/, surfaces/)
api/, server/   serverless endpoints and their pure, unit-tested helpers
supabase/bb/    schema, RLS policies, RPCs, storage bucket (with rollbacks)
e2e/            Playwright specs with mocked backend
scripts/        build and bundle-secret-scan helpers
```

## Development history

This public copy starts with a fresh history. The product was built in a private repository; this card is generated from that repository's git log (all branches) and GitHub's language stats on 2026-12-14.

![Development history](docs/development-history.svg)
