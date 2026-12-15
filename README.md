# Prospect Tracker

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

The Playwright suite (`npm run test:e2e`) mocks Supabase and needs a built app served locally;
it is not part of the default test run.

## Layout

```
src/            app (components in crm/, state in store/, logic in lib/, hooks/, surfaces/)
api/, server/   serverless endpoints and their pure, unit-tested helpers
supabase/bb/    schema, RLS policies, RPCs, storage bucket (with rollbacks)
e2e/            Playwright specs with mocked backend
scripts/        build and bundle-secret-scan helpers
```
